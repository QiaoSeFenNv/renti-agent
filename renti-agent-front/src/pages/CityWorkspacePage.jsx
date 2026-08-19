import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { BrandMark } from '../components/site/SiteHeader.jsx'
import Badge from '../components/ui/Badge.jsx'
import Button from '../components/ui/Button.jsx'
import { EmptyState, LoadingBlock, Spinner } from '../components/ui/Feedback.jsx'
import Modal from '../components/ui/Modal.jsx'
import Pagination from '../features/admin/components/Pagination.jsx'
import RecommendationCard from '../features/workspace/RecommendationCard.jsx'
import RequirementSummary from '../features/workspace/RequirementSummary.jsx'
import SearchPanel from '../features/workspace/SearchPanel.jsx'
import ToolTraceBar from '../features/workspace/ToolTraceBar.jsx'
import {
  MARKER_LIMIT,
  escapeHtml,
  formatPrice,
  imgSrc,
  normalizeImportedListing,
  normalizeMarker,
  normalizeRecommendation,
  radiusToZoom,
  readField,
  sortListings,
  toNumber,
} from '../features/workspace/utils.js'
import useCityMap from '../hooks/useCityMap.js'
import { getCityCenter, listEnabledCityOptions, rememberCity } from '../features/city/entryCity.js'
import { agentService, listingService, searchService } from '../services/searchService.js'
import { userService } from '../services/userService.js'
import { useAuthStore } from '../store/authStore.js'

const DEFAULT_CENTER = [121.4737, 31.2304]
const DEFAULT_PAGE_SIZE = 10

/** 列表骨架占位 */
function ListingSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      {[0, 1, 2].map((key) => (
        <div key={key} className="animate-pulse rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/[0.06]">
          <div className="flex gap-3">
            <div className="h-20 w-24 rounded-xl bg-white/[0.07]" />
            <div className="flex-1 space-y-2 py-1">
              <div className="h-3.5 w-3/4 rounded bg-white/[0.07]" />
              <div className="h-3 w-1/2 rounded bg-white/[0.06]" />
              <div className="h-3.5 w-1/3 rounded bg-white/[0.07]" />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * 城市地图工作台：全屏暗色地图为主界面，搜索命令条与结果列表以玻璃面板悬浮其上。
 * 功能对齐旧版 CityPage.vue：自然语言搜索、Agent 深度搜索、地图选点、
 * 半径圈、marker 联动、收藏、分页、user_import 自有房源模式。
 */
function CityWorkspacePage() {
  const { cityName } = useParams()
  const city = cityName || '上海'
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const mode = searchParams.get('mode') === 'user_import' ? 'user_import' : 'system_search'
  const isImportMode = mode === 'user_import'
  const { status: authStatus, user, fetchSession, logout } = useAuthStore()

  const { containerRef, engineRef, ready: mapReady, error: mapError } = useCityMap({
    center: DEFAULT_CENTER,
    zoom: 12,
  })

  const [settings, setSettings] = useState(null)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [queryText, setQueryText] = useState(() => searchParams.get('q') || '')
  const [search, setSearch] = useState({ status: 'idle', error: '', result: null, engine: 'latest' })
  const [radius, setRadius] = useState(null)
  const [sort, setSort] = useState('score_desc')
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState('')
  const [markerScope, setMarkerScope] = useState('all')
  const [panelOpen, setPanelOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [favoriteIds, setFavoriteIds] = useState(() => new Set())
  const [actionError, setActionError] = useState('')
  const [imported, setImported] = useState({ status: 'idle', error: '', items: [] })
  const [resolvingPoint, setResolvingPoint] = useState(false)
  const [manualTarget, setManualTarget] = useState(null)
  const [entryNotice, setEntryNotice] = useState(() => searchParams.get('entry') || '')
  const [citySwitcherOpen, setCitySwitcherOpen] = useState(false)
  const [switchableCities, setSwitchableCities] = useState([])
  const [citySearch, setCitySearch] = useState('')
  const citySwitcherRef = useRef(null)
  const [mapPick, setMapPick] = useState(null)
  const [anchors, setAnchors] = useState([])
  const [anchorSaving, setAnchorSaving] = useState(false)
  const [customAnchorLabel, setCustomAnchorLabel] = useState('')
  const [customAnchorOpen, setCustomAnchorOpen] = useState(false)
  const anchorMarkersRef = useRef([])
  const connectLinesRef = useRef([])
  const [refPoints, setRefPoints] = useState([])
  const refPointMarkersRef = useRef([])

  /** 临时参考点：仅存于当前会话，随智能查询传给 LLM 做距离分析 */
  const addReferencePoint = () => {
    if (!mapPick) return
    setRefPoints((prev) => {
      if (prev.length >= 6) return prev
      return [...prev, { label: `参考点${prev.length + 1}`, longitude: mapPick.lng, latitude: mapPick.lat }]
    })
    setMapPick(null)
  }

  const removeReferencePoint = (label) => {
    setRefPoints((prev) => prev.filter((point) => point.label !== label))
  }

  /** 切换城市后清掉上个城市的临时参考点（坐标已无意义） */
  useEffect(() => {
    setRefPoints([])
  }, [city])

  const [clearingAnchors, setClearingAnchors] = useState(false)
  const [confirmClearAnchors, setConfirmClearAnchors] = useState(false)

  /** 一键清空常用地点（家/公司等，服务端删除；由 Modal 二次确认后执行） */
  const clearSavedAnchors = async () => {
    if (clearingAnchors || anchors.length === 0) return
    setClearingAnchors(true)
    try {
      await Promise.all(anchors.map((place) => userService.removeSavedPlace(place.id).catch(() => null)))
      setAnchors([])
      setConfirmClearAnchors(false)
    } finally {
      setClearingAnchors(false)
    }
  }

  useEffect(() => {
    const engine = engineRef.current
    if (!mapReady || !engine) return undefined
    refPointMarkersRef.current.forEach((marker) => marker.remove())
    refPointMarkersRef.current = refPoints.map((point) =>
      engine.addMarker({
        lnglat: [point.longitude, point.latitude],
        anchor: 'bottom',
        zIndex: 145,
        html: `<span class="cursor-pointer whitespace-nowrap rounded-full bg-orange-500/90 px-2 py-0.5 text-[11px] font-medium text-white ring-1 ring-white/30 shadow" title="点击移除该参考点">📍 ${escapeHtml(point.label)} ×</span>`,
        onClick: () => removeReferencePoint(point.label),
      }),
    )
    return () => {
      refPointMarkersRef.current.forEach((marker) => marker.remove())
      refPointMarkersRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, refPoints])

  /** 进入提示 3 秒后自动消失 */
  useEffect(() => {
    if (!entryNotice) return undefined
    const timer = setTimeout(() => setEntryNotice(''), 3000)
    return () => clearTimeout(timer)
  }, [entryNotice])

  /** 切换城市后把地图定位到该城市（城市默认坐标来自 /api/cities，GCJ02） */
  useEffect(() => {
    const engine = engineRef.current
    if (!mapReady || !engine) return
    let disposed = false
    getCityCenter(city).then((centerPoint) => {
      if (!disposed && centerPoint) engine.setView(centerPoint, 11)
    })
    return () => {
      disposed = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, city])

  /** 用户锚点（家/公司等）：加载 + 地图 marker 渲染 */
  useEffect(() => {
    let disposed = false
    userService
      .getSavedPlaces()
      .then((data) => {
        if (!disposed) setAnchors(Array.isArray(data?.places) ? data.places : [])
      })
      .catch(() => {})
    return () => {
      disposed = true
    }
  }, [])

  useEffect(() => {
    const engine = engineRef.current
    if (!mapReady || !engine) return undefined
    anchorMarkersRef.current.forEach((marker) => marker.remove())
    anchorMarkersRef.current = anchors
      .filter((place) => Number.isFinite(Number(place.longitude)) && Number.isFinite(Number(place.latitude)))
      .map((place) => {
        const icon = /家/.test(place.label) ? '🏠' : /公司/.test(place.label) ? '🏢' : '⭐'
        return engine.addMarker({
          lnglat: [Number(place.longitude), Number(place.latitude)],
          anchor: 'bottom',
          zIndex: 140,
          html: `<span class="whitespace-nowrap rounded-full bg-amber-500/90 px-2 py-0.5 text-[11px] font-medium text-white ring-1 ring-white/30 shadow">${icon} ${escapeHtml(place.label)}</span>`,
        })
      })
    return () => {
      anchorMarkersRef.current.forEach((marker) => marker.remove())
      anchorMarkersRef.current = []
    }
  }, [mapReady, engineRef, anchors])

  /** 选中房源 → 从每个锚点画公交真实路线（虚线） */
  useEffect(() => {
    const engine = engineRef.current
    if (!mapReady || !engine) return undefined
    // 清理旧连线
    connectLinesRef.current.forEach((item) => item.remove())
    connectLinesRef.current = []

    if (!selectedId || anchors.length === 0) return undefined

    // 找到选中房源坐标
    const selectedListing = listingIndexRef.current.get(selectedId)
    if (!selectedListing) return undefined
    const listingLng = toNumber(selectedListing.longitude)
    const listingLat = toNumber(selectedListing.latitude)
    if (!Number.isFinite(listingLng) || !Number.isFinite(listingLat)) return undefined

    const validAnchors = anchors.filter(
      (place) => Number.isFinite(Number(place.longitude)) && Number.isFinite(Number(place.latitude)),
    )

    const currentCity = stateRef.current.city || '上海'

    // 本轮 effect 的取消标志：cleanup 置 true 后，迟到的异步响应直接丢弃，
    // 不再向地图画线、不向 ref 写入——避免 StrictMode 双调用或快速切换房源时
    // 上一轮 commute 响应回来后画出幽灵线，与新一轮路线重叠成「虚线+实线」
    let cancelled = false

    const makeLabel = (route, prefix = '') => {
      if (!route) return ''
      const parts = []
      if (route.distanceM) parts.push(route.distanceM >= 1000 ? `${(route.distanceM / 1000).toFixed(1)}km` : `${route.distanceM}m`)
      if (route.durationSeconds) parts.push(`${Math.round(route.durationSeconds / 60)}min`)
      if (Array.isArray(route.lines) && route.lines.length > 0) parts.push(route.lines.slice(0, 2).join('/'))
      return `${prefix}${parts.filter(Boolean).join(' · ')}`
    }

    /** 为某个锚点请求公交路线 */
    const fetchRoute = (place, color) => {
      const anchorLng = Number(place.longitude)
      const anchorLat = Number(place.latitude)

      // 先画一条直线占位，等 API 返回后替换
      const placeholder = engine.addPolyline({
        path: [
          [anchorLng, anchorLat],
          [listingLng, listingLat],
        ],
        color,
        weight: 4,
        opacity: 0.4,
        dashed: true,
      })
      connectLinesRef.current.push(placeholder)

      listingService
        .commute({
          originLongitude: anchorLng,
          originLatitude: anchorLat,
          destinationLongitude: listingLng,
          destinationLatitude: listingLat,
          city: currentCity,
          mode: 'transit',
        })
        .then((data) => {
          // effect 已被清理（StrictMode 重挂载 / 切换房源）→ 丢弃迟到的响应，
          // 既不画新线也不改 ref，否则会和下一轮的占位线/路线重叠出两条线
          if (cancelled) return
          const transit = data?.transit
          const tPath = transit?.path
          const driving = data?.driving
          const dPath = driving?.path

          // 公交虚线：清晰可见，黑色底标签白字
          if (data?.ok && tPath && tPath.length > 1) {
            connectLinesRef.current.push(engine.addPolyline({
              path: tPath,
              color,
              weight: 4,
              opacity: 0.9,
              dashed: true,
            }))
            const tMid = tPath[Math.floor(tPath.length / 2)]
            if (tMid) {
              const label = makeLabel(transit, '公交 ')
              if (label) {
                connectLinesRef.current.push(engine.addMarker({
                  lnglat: tMid,
                  anchor: 'bottom',
                  zIndex: 240,
                  html: `<span class="whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold ring-2 shadow-lg backdrop-blur" style="background:#111827;color:#fff">${label}</span>`,
                }))
              }
            }
            // 替换占位直线
            placeholder.remove()
            const idx = connectLinesRef.current.indexOf(placeholder)
            if (idx >= 0) connectLinesRef.current.splice(idx, 1)
          } else if (data?.ok && dPath && dPath.length > 1) {
            // 后端在公交查询失败时会回退为驾车路径：把它同样画成虚线，
            // 避免占位直线一直留着、与驾车回退路径叠加出两条线
            connectLinesRef.current.push(engine.addPolyline({
              path: dPath,
              color,
              weight: 4,
              opacity: 0.9,
              dashed: true,
            }))
            const dMid = dPath[Math.floor(dPath.length / 2)]
            if (dMid) {
              const label = makeLabel(driving, '驾车 ')
              if (label) {
                connectLinesRef.current.push(engine.addMarker({
                  lnglat: dMid,
                  anchor: 'bottom',
                  zIndex: 240,
                  html: `<span class="whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold ring-2 shadow-lg backdrop-blur" style="background:#111827;color:#fff">${label}</span>`,
                }))
              }
            }
            // 替换占位直线
            placeholder.remove()
            const idx = connectLinesRef.current.indexOf(placeholder)
            if (idx >= 0) connectLinesRef.current.splice(idx, 1)
          }
        })
        .catch(() => {
          // API 失败时占位直线保留，不额外处理
        })
    }

    validAnchors.forEach((place) => {
      const color = /家/.test(place.label) ? '#2563eb' : /公司/.test(place.label) ? '#ea580c' : '#9333ea'
      fetchRoute(place, color)
    })

    return () => {
      cancelled = true
      connectLinesRef.current.forEach((item) => item.remove())
      connectLinesRef.current = []
    }
  }, [mapReady, engineRef, selectedId, anchors])

  /** 点击弹窗内保存锚点：立即落库，避免用户离开丢失标记 */
  const saveAnchorFromPick = async (label) => {
    if (!mapPick || anchorSaving || !label) return
    setAnchorSaving(true)
    try {
      const data = await userService.saveSavedPlace({
        label,
        longitude: mapPick.lng,
        latitude: mapPick.lat,
        city,
      })
      if (data?.ok === false) throw new Error(data?.summary || '保存失败')
      setAnchors((prev) => [data.place, ...prev.filter((place) => place.label !== label)])
      setMapPick(null)
      setCustomAnchorOpen(false)
      setCustomAnchorLabel('')
    } catch (err) {
      setActionError(err?.message || '锚点保存失败')
      setMapPick(null)
    } finally {
      setAnchorSaving(false)
    }
  }

  /** 点击弹窗内选择“设为目标点”：按原逻辑解析并搜索 */
  const searchFromPick = async () => {
    if (!mapPick) return
    const { lng, lat } = mapPick
    setMapPick(null)
    const current = stateRef.current
    setPanelOpen(true)
    setResolvingPoint(true)
    let center = [lng, lat]
    let label = '地图选点'
    try {
      const data = await searchService.resolvePlace({
        name: '地图选点',
        type: 'custom_point',
        longitude: lng,
        latitude: lat,
        city: current.city,
      })
      const place = data?.place || data || {}
      const resolvedLng = toNumber(readField(place, 'longitude', 'lng'))
      const resolvedLat = toNumber(readField(place, 'latitude', 'lat'))
      if (Number.isFinite(resolvedLng) && Number.isFinite(resolvedLat)) center = [resolvedLng, resolvedLat]
      if (place.name && place.name !== 'custom_point') label = place.name
    } catch {
      // 解析失败时直接以点击坐标为中心搜索
    } finally {
      setResolvingPoint(false)
    }
    await runSearch({ source: 'map_click', center, label })
  }

  /** 记住本次城市（下次「开始找房」直达）；entry 参数只用于首次提示，随后从 URL 清掉 */
  useEffect(() => {
    rememberCity(city)
    if (searchParams.get('entry')) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('entry')
          return next
        },
        { replace: true },
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city])

  useEffect(() => {
    if (!citySwitcherOpen) return undefined
    const onClickOutside = (event) => {
      if (citySwitcherRef.current && !citySwitcherRef.current.contains(event.target)) setCitySwitcherOpen(false)
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [citySwitcherOpen])

  const toggleCitySwitcher = async () => {
    const next = !citySwitcherOpen
    setCitySwitcherOpen(next)
    setCitySearch('')
    if (next && switchableCities.length === 0) {
      setSwitchableCities(await listEnabledCityOptions())
    }
  }

  const switchCity = (name) => {
    setCitySwitcherOpen(false)
    if (name && name !== city) {
      rememberCity(name)
      navigate(`/city/${encodeURIComponent(name)}${isImportMode ? '?mode=user_import' : ''}`)
    }
  }

  const seqRef = useRef(0)
  const markersRef = useRef([])
  const targetMarkerRef = useRef(null)
  const circleRef = useRef(null)
  const lastSearchRef = useRef(null)
  const autoSearchedRef = useRef(false)
  const menuRef = useRef(null)
  const listingIndexRef = useRef(new Map())

  /** 每页条数：用户可在分页条上临时切换（5/10/15），否则取账号设置 */
  const [pageSizeOverride, setPageSizeOverride] = useState(null)
  const pageSize = useMemo(() => {
    if (pageSizeOverride) return pageSizeOverride
    const size = toNumber(readField(settings || {}, 'listingPageSize', 'listing_page_size'))
    return Number.isFinite(size) && size > 0 ? size : DEFAULT_PAGE_SIZE
  }, [settings, pageSizeOverride])

  /** 地图回调等异步场景读取最新状态 */
  const stateRef = useRef({})
  stateRef.current = { city, mode, queryText, radius, sort, settings, navigate, pageSize, refPoints }

  useEffect(() => {
    if (authStatus === 'idle') fetchSession()
  }, [authStatus, fetchSession])

  useEffect(() => {
    if (!menuOpen) return undefined
    const onClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [menuOpen])

  /* ---------------- 首载：用户设置 + 收藏列表 ---------------- */

  useEffect(() => {
    let disposed = false
    userService
      .getSettings()
      .then((data) => {
        if (disposed) return
        const value = data?.settings || data || {}
        setSettings(value)
        const savedSort = readField(value, 'defaultSort', 'default_sort')
        if (savedSort === 'price_asc' || savedSort === 'score_desc') setSort(savedSort)
      })
      .catch(() => {})
      .finally(() => {
        if (!disposed) setSettingsLoaded(true)
      })

    userService
      .getFavorites()
      .then((data) => {
        if (disposed) return
        const rows = Array.isArray(data?.favorites) ? data.favorites : []
        setFavoriteIds(
          new Set(
            rows
              .map((row) => String(readField(row, 'listingId', 'listing_id') ?? row?.listing?.id ?? ''))
              .filter(Boolean),
          ),
        )
      })
      .catch(() => {})

    return () => {
      disposed = true
    }
  }, [])

  /* ---------------- 搜索链路 ---------------- */

  /**
   * 全量兜底：拉取库表在架房源的第 pageNumber 页（按采集时间倒序）。
   * 上海在架房源是三万条量级，分页在服务端做——早先固定只取前 100 条，后面的数据根本翻不到。
   */
  const loadLatest = useCallback(async (pageNumber = 1) => {
    const current = stateRef.current
    const seq = ++seqRef.current
    setSearch({ status: 'loading', error: '', result: null, engine: 'latest' })
    setSelectedId('')
    setPage(Math.max(1, pageNumber))
    setActionError('')
    setManualTarget(null)
    engineRef.current?.closePopup()
    try {
      const data = await listingService.latest(current.city, current.pageSize, Math.max(1, pageNumber))
      if (seq !== seqRef.current) return
      const rows = Array.isArray(data?.listings) ? data.listings : []
      const total = toNumber(data?.total, rows.length)
      lastSearchRef.current = null
      setSearch({
        status: 'ready',
        error: '',
        engine: 'latest',
        result: {
          recommendations: rows,
          total,
          serverTotalPages: Math.max(1, toNumber(data?.totalPages, 1)),
          summary: `共 ${total} 条在架房源（按采集时间倒序），当前第 ${toNumber(data?.page, 1)} 页。`,
        },
      })
      const next = new URLSearchParams()
      next.set('mode', current.mode)
      setSearchParams(next, { replace: true })
    } catch (err) {
      if (seq !== seqRef.current) return
      setSearch({ status: 'error', error: err?.message || '房源加载失败，请稍后重试', result: null, engine: 'latest' })
    }
  }, [setSearchParams])

  /** 导入房源检索结果 → 平台 result 形状（recommendations + 匹配理由），复用下游渲染 */
  const normalizeImportResult = (data) => {
    const matches = Array.isArray(data?.matches) ? data.matches : []
    const recommendations = matches.map((m) => ({
      id: m.listingId,
      title: m.title,
      community: m.community,
      district: m.district,
      layout: m.layout,
      rentPrice: m.rentPrice,
      score: m.score,
      match: m.matchedQuery || '',
      reasons: [],
      tags: [],
      longitude: m.longitude,
      latitude: m.latitude,
    }))
    return {
      ok: data?.ok !== false,
      summary: data?.summary || `检索到 ${recommendations.length} 套导入房源。`,
      total: recommendations.length,
      recommendations,
      graphContext: data?.graphContext || [],
    }
  }

  const runSearch = useCallback(
    async (params = {}) => {
      const { queryText: qArg, source = 'text', center = null, label = '' } = params
      const current = stateRef.current
      const q = String(qArg !== undefined ? qArg : current.queryText || '').trim()
      // 无输入且非地图选点 → 全量展示最新采集房源，而不是注入默认搜索词
      if (!q && !center) {
        await loadLatest()
        return
      }
      const searchText = q || `${label || '地图选点'}附近的租房房源`
      const hasRadiusOverride = Object.prototype.hasOwnProperty.call(params, 'radiusMeters')
      const effectiveRadius = hasRadiusOverride ? params.radiusMeters : current.radius
      const numericRadius = toNumber(effectiveRadius)
      const seq = ++seqRef.current

      setSearch({ status: 'loading', error: '', result: null, engine: 'agent' })
      setSelectedId('')
      setPage(1)
      setActionError('')
      engineRef.current?.closePopup()

      const payload = {
        queryText: searchText,
        city: current.city,
        source,
        sort: current.sort,
      }
      // radiusMeters = 0 表示“全城”；未选择时不传，由后端按默认/用户设置取值
      const isCityWide = numericRadius === 0
      if (Number.isFinite(numericRadius) && numericRadius >= 0) payload.radiusMeters = numericRadius
      const modelProfile = readField(current.settings || {}, 'modelProfile', 'model_profile')
      if (modelProfile) payload.modelProfile = modelProfile
      // 地图上的临时参考点：交给 LLM 分析每套推荐到各参考点的距离
      if (Array.isArray(current.refPoints) && current.refPoints.length > 0) {
        payload.referencePoints = current.refPoints
      }
      // 全城查询不携带选点中心，直接检索全城数据；选点保留在 lastSearchRef，切回具体半径时继续生效
      if (center && !isCityWide) {
        setManualTarget({ lng: center[0], lat: center[1], label: label || '地图选点' })
        payload.center = { longitude: center[0], latitude: center[1], label: label || '地图选点' }
        payload.longitude = center[0]
        payload.latitude = center[1]
        payload.label = label || '地图选点'
      } else {
        setManualTarget(null)
      }

      try {
        // 导入房源模式：复用平台检索链路（MQE/HyDE 查询扩展 + 独立库），仅换数据源
        const data = isImportMode
          ? await userService.searchImportedListings(searchText, current.city, 10)
          : await agentService.rentalSearch(payload)
        if (seq !== seqRef.current) return
        lastSearchRef.current = { queryText: q, source, center, label }
        const result = isImportMode ? normalizeImportResult(data) : data
        setSearch({ status: 'ready', error: '', result, engine: 'agent' })
        const next = new URLSearchParams()
        if (q) next.set('q', q)
        next.set('mode', current.mode)
        setSearchParams(next, { replace: true })
      } catch (err) {
        if (seq !== seqRef.current) return
        setSearch({ status: 'error', error: err?.message || '搜索请求失败，请稍后重试', result: null, engine: 'agent' })
      }
    },
    [setSearchParams, loadLatest],
  )

  /** 普通查询：关键字直查 PG，不调用 LLM、不消耗额度 */
  const runKeywordSearch = useCallback(async () => {
    const current = stateRef.current
    const q = String(current.queryText || '').trim()
    if (!q) {
      await loadLatest()
      return
    }
    const seq = ++seqRef.current
    setSearch({ status: 'loading', error: '', result: null, engine: 'keyword' })
    setSelectedId('')
    setPage(1)
    setActionError('')
    setManualTarget(null)
    engineRef.current?.closePopup()
    try {
      const data = await searchService.keywordSearch({
        query: q,
        city: current.city,
        sort: current.sort,
        limit: 100,
      })
      if (seq !== seqRef.current) return
      lastSearchRef.current = null
      setSearch({ status: 'ready', error: '', engine: 'keyword', result: data || null })
      const next = new URLSearchParams()
      next.set('q', q)
      next.set('mode', current.mode)
      setSearchParams(next, { replace: true })
    } catch (err) {
      if (seq !== seqRef.current) return
      setSearch({ status: 'error', error: err?.message || '查询失败，请稍后重试', result: null, engine: 'keyword' })
    }
  }, [loadLatest, setSearchParams])

  /** 每页条数切换后，「全量展示」需按新 page size 重新拉服务端分页 */
  useEffect(() => {
    if (pageSizeOverride && !isImportMode && search.engine === 'latest') loadLatest(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageSizeOverride])

  /** 持久化工作台查询状态（详情返回时恢复，避免重新加载刷新结果） */
  useEffect(() => {
    if (search.status !== 'ready') return
    try {
      sessionStorage.setItem(
        `renti.workspace.${city}`,
        JSON.stringify({
          queryText,
          search: { status: 'ready', error: '', result: search.result, engine: search.engine },
          sort,
          page,
          radius,
          lastSearch: lastSearchRef.current,
        }),
      )
    } catch {
      /* 存储失败不影响使用 */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, queryText, sort, page, radius, city])

  /** 首屏：优先恢复上次查询状态；否则有 ?q= 走深度搜索，没有则展示最新采集的全量房源 */
  useEffect(() => {
    if (autoSearchedRef.current || !settingsLoaded || isImportMode) return
    autoSearchedRef.current = true
    try {
      const raw = sessionStorage.getItem(`renti.workspace.${city}`)
      if (raw) {
        const saved = JSON.parse(raw)
        if (saved && saved.search && saved.search.result) {
          setSearch(saved.search)
          setQueryText(saved.queryText || '')
          setSort(saved.sort || 'score_desc')
          setPage(saved.page || 1)
          setRadius(saved.radius ?? null)
          if (saved.lastSearch) lastSearchRef.current = saved.lastSearch
          return
        }
      }
    } catch {
      /* 恢复失败则走正常加载 */
    }
    const q = searchParams.get('q')
    if (q && q.trim()) runSearch({ queryText: q.trim() })
    else loadLatest()
  }, [settingsLoaded, isImportMode, searchParams, runSearch, loadLatest, city])

  /* ---------------- user_import 模式：导入房源 ---------------- */

  const loadImported = useCallback(async () => {
    setImported((prev) => ({ ...prev, status: 'loading', error: '' }))
    try {
      const data = await userService.getImportedListings(stateRef.current.city)
      const rows = Array.isArray(data?.listings) ? data.listings : []
      setImported({
        status: 'ready',
        error: '',
        items: rows.map((row) => normalizeImportedListing(row, stateRef.current.city)).filter(Boolean),
      })
    } catch (err) {
      setImported({ status: 'error', error: err?.message || '导入房源加载失败', items: [] })
    }
  }, [])

  useEffect(() => {
    if (isImportMode) loadImported()
  }, [isImportMode, loadImported])

  /* ---------------- 派生数据 ---------------- */

  const result = search.result
  const needsClarification = readField(result || {}, 'intent') === 'needs_clarification'

  const recommendations = useMemo(() => {
    const rows = Array.isArray(result?.recommendations) ? result.recommendations : []
    return rows.map(normalizeRecommendation)
  }, [result])

  const resultCenter = useMemo(() => {
    const center = result?.center
    const lng = toNumber(readField(center || {}, 'longitude', 'lng'))
    const lat = toNumber(readField(center || {}, 'latitude', 'lat'))
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null
    return { lng, lat, label: center?.label || '目标位置' }
  }, [result])

  const targetCenter = resultCenter || manualTarget
  const selectedRadius = toNumber(radius)

  const listings = useMemo(() => {
    if (isImportMode) {
      // 语义检索（智能检索）命中时用其结果；否则按关键词过滤全量导入列表
      if (Array.isArray(result?.recommendations) && result.recommendations.length > 0) {
        return sortListings(result.recommendations, sort)
      }
      const keyword = queryText.trim().toLowerCase()
      const rows = keyword
        ? imported.items.filter((item) => `${item.title} ${item.location} ${item.community}`.toLowerCase().includes(keyword))
        : imported.items
      return sortListings(rows, sort)
    }
    return sortListings(recommendations, sort)
  }, [isImportMode, imported.items, queryText, recommendations, sort, result])

  useEffect(() => {
    listingIndexRef.current = new Map(listings.map((item) => [item.id, item]))
  }, [listings])

  // 「全量展示」是服务端分页（后端返回本页数据 + 真实 totalPages）；
  // 搜索/智能体引擎返回的是一次性的推荐集，仍在客户端切片。
  const serverPaged = !isImportMode && search.engine === 'latest'
  const totalCount = serverPaged ? toNumber(result?.total, listings.length) : listings.length
  const totalPages = serverPaged
    ? Math.max(1, toNumber(result?.serverTotalPages, 1))
    : Math.max(1, Math.ceil(listings.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const pagedListings = useMemo(
    () => (serverPaged ? listings : listings.slice((safePage - 1) * pageSize, safePage * pageSize)),
    [serverPaged, listings, safePage, pageSize],
  )

  const markers = useMemo(() => {
    const rows = isImportMode
      ? listings
      : Array.isArray(result?.markers) && result.markers.length > 0
        ? result.markers.map(normalizeMarker)
        : recommendations
    return rows.filter((item) => Number.isFinite(item.longitude) && Number.isFinite(item.latitude))
  }, [isImportMode, listings, result, recommendations])

  const visibleMarkers = useMemo(() => {
    if (markerScope === 'all') return markers.slice(0, MARKER_LIMIT)
    const ids = new Set(pagedListings.map((item) => item.id))
    return markers.filter((item) => ids.has(item.id))
  }, [markers, markerScope, pagedListings])

  const resultRadius = useMemo(() => {
    const value = toNumber(readField(result || {}, 'radiusMeters', 'radius_meters'))
    if (Number.isFinite(value) && value > 0) return value
    return Number.isFinite(selectedRadius) && selectedRadius > 0 ? selectedRadius : null
  }, [result, selectedRadius])

  const agentIntent = result?.agent?.intent || null
  const warnings = Array.isArray(result?.warnings) ? result.warnings.filter(Boolean) : []

  /* ---------------- 地图：InfoWindow / marker / 目标点 ---------------- */

  const openInfoWindow = useCallback(
    (item) => {
      const engine = engineRef.current
      if (!engine || !item || !Number.isFinite(item.longitude) || !Number.isFinite(item.latitude)) return

      const root = document.createElement('div')
      root.className = 'w-64 overflow-hidden rounded-2xl bg-surface-raised shadow-float ring-1 ring-white/10'
      const src = imgSrc(item.image)
      const priceText = Number.isFinite(item.rentPrice)
        ? `${formatPrice(item.rentPrice)}/月`
        : item.priceLabel || '价格待确认'
      root.innerHTML = `
        ${
          src
            ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(item.title)}" class="h-28 w-full object-cover" onerror="this.style.display='none'" />`
            : '<div class="flex h-16 items-center justify-center bg-gradient-to-br from-brand-50 to-sky-100 text-xs text-ink-400">暂无图片</div>'
        }
        <div class="space-y-1 p-3">
          <p class="truncate text-sm font-semibold text-ink-900">${escapeHtml(item.title)}</p>
          <p class="font-mono text-sm font-semibold text-brand-300">${escapeHtml(priceText)}</p>
        </div>`
      const detailButton = document.createElement('button')
      detailButton.type = 'button'
      detailButton.textContent = '查看详情'
      detailButton.className =
        'block w-full bg-brand-gradient px-3 py-2.5 text-center text-xs font-semibold text-white transition hover:brightness-110'
      detailButton.addEventListener('click', () => {
        stateRef.current.navigate(`/property/${encodeURIComponent(item.id)}`)
      })
      root.appendChild(detailButton)

      engine.openPopup({ lnglat: [item.longitude, item.latitude], element: root, offsetY: -40 })
    },
    [engineRef],
  )

  /** 房源 marker 渲染（当前页 / 前 100 条） */
  useEffect(() => {
    const engine = engineRef.current
    if (!mapReady || !engine) return
    markersRef.current.forEach((marker) => marker.remove())
    markersRef.current = visibleMarkers.map((marker) => {
      const selected = marker.id === selectedId
      const pillClass = [
        'map-listing-marker inline-block whitespace-nowrap rounded-full px-3 py-1.5 font-mono text-xs font-bold transition ring-1',
        selected
          ? 'map-listing-marker--selected'
          : marker.withinRadius === false
            ? 'map-listing-marker--muted'
            : 'map-listing-marker--default',
      ].join(' ')
      const text = marker.priceLabel || marker.title || '房源'
      return engine.addMarker({
        lnglat: [marker.longitude, marker.latitude],
        anchor: 'bottom',
        zIndex: selected ? 130 : 110,
        html: `<button type="button" class="${pillClass}" aria-label="${escapeHtml(`${marker.title || '房源'} ${marker.priceLabel || ''}`)}">${escapeHtml(text)}</button>`,
        onClick: () => {
          setSelectedId(marker.id)
          const item = listingIndexRef.current.get(marker.id) || marker
          openInfoWindow(item)
          document
            .getElementById(`listing-card-${marker.id}`)
            ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        },
      })
    })
  }, [mapReady, engineRef, visibleMarkers, selectedId, openInfoWindow])

  /** 目标点 marker + 半径圈；搜索结果变化时定位地图 */
  useEffect(() => {
    const engine = engineRef.current
    if (!mapReady || !engine) return
    targetMarkerRef.current?.remove()
    targetMarkerRef.current = null
    circleRef.current?.remove()
    circleRef.current = null
    if (!targetCenter) return

    targetMarkerRef.current = engine.addMarker({
      lnglat: [targetCenter.lng, targetCenter.lat],
      anchor: 'center',
      zIndex: 150,
      html: `<div class="map-target-ripple map-target-ripple--point" aria-label="${escapeHtml(targetCenter.label || '目标点')}">
        <span class="map-target-ripple__wave map-target-ripple__wave--one"></span>
        <span class="map-target-ripple__wave map-target-ripple__wave--two"></span>
        <span class="map-target-ripple__wave map-target-ripple__wave--three"></span>
        <span class="map-target-ripple__final-ring"></span>
        <span class="map-target-ripple__core"></span>
      </div>`,
    })

    if (Number.isFinite(resultRadius) && resultRadius > 0) {
      circleRef.current = engine.addCircle({
        lnglat: [targetCenter.lng, targetCenter.lat],
        radius: resultRadius,
      })
      engine.setView([targetCenter.lng, targetCenter.lat], radiusToZoom(resultRadius))
    } else {
      engine.setView([targetCenter.lng, targetCenter.lat], 11)
    }
  }, [mapReady, engineRef, targetCenter, resultRadius])

  /** 地图点击 → 弹出选择：设为搜索目标点 / 标记为家/公司/其他锚点（导入模式同样可用） */
  const handleMapClickRef = useRef(null)
  handleMapClickRef.current = (lng, lat) => {
    setCustomAnchorOpen(false)
    setCustomAnchorLabel('')
    setMapPick({ lng, lat })
  }

  useEffect(() => {
    const engine = engineRef.current
    if (!mapReady || !engine) return undefined
    const handler = ([lng, lat]) => handleMapClickRef.current?.(lng, lat)
    engine.onClick(handler)
    return () => engine.offClick?.(handler)
  }, [mapReady, engineRef])

  /** 卸载时清理覆盖物（地图销毁由 useCityMap 负责） */
  useEffect(
    () => () => {
      markersRef.current.forEach((marker) => marker.remove())
      markersRef.current = []
      targetMarkerRef.current?.remove()
      circleRef.current?.remove()
      connectLinesRef.current.forEach((line) => line.remove())
      connectLinesRef.current = []
      engineRef.current?.closePopup()
    },
    [],
  )

  /* ---------------- 交互 ---------------- */

  const handleSelectListing = (item) => {
    setSelectedId(item.id)
    const engine = engineRef.current
    if (engine && Number.isFinite(item.longitude) && Number.isFinite(item.latitude)) {
      engine.setView([item.longitude, item.latitude], 16)
      openInfoWindow(item)
    }
  }

  const handleRadiusChange = (value) => {
    setRadius(value)
    const last = lastSearchRef.current
    if (last) {
      runSearch({
        queryText: last.queryText,
        source: last.source,
        center: last.center,
        label: last.label,
        radiusMeters: value,
      })
    }
  }

  const handleRetry = () => {
    const last = lastSearchRef.current
    if (last) {
      runSearch({ queryText: last.queryText, source: last.source, center: last.center, label: last.label })
    } else {
      loadLatest()
    }
  }

  const handleToggleFavorite = async (item) => {
    setActionError('')
    try {
      if (favoriteIds.has(item.id)) {
        await userService.removeFavorite(item.id)
        setFavoriteIds((prev) => {
          const next = new Set(prev)
          next.delete(item.id)
          return next
        })
      } else {
        await userService.saveFavorite({
          listingId: item.id,
          listing: {
            id: item.id,
            title: item.title,
            price: Number.isFinite(item.rentPrice) ? `¥${item.rentPrice}/月` : item.priceLabel || '价格待确认',
            location: [item.district, item.businessArea].filter(Boolean).join(' ') || item.location || '',
            image: item.image || '',
          },
        })
        setFavoriteIds((prev) => new Set(prev).add(item.id))
      }
    } catch (err) {
      setActionError(err?.message || '收藏操作失败，请稍后重试')
    }
  }

  const handleLogout = async () => {
    setMenuOpen(false)
    await logout()
    navigate('/')
  }

  const changePage = (next) => {
    const target = Math.min(Math.max(1, next), totalPages)
    if (target === safePage) return
    if (serverPaged) {
      loadLatest(target)
      return
    }
    setPage(target)
    setSelectedId('')
  }

  const nickname = user?.nickname || user?.displayName || user?.email || '用户'
  const avatarChar = nickname.trim().charAt(0).toUpperCase() || 'U'
  const searchLoading = search.status === 'loading'

  /* ---------------- 渲染 ---------------- */

  const renderResultsBody = () => {
    if (isImportMode) {
      if (imported.status === 'loading' || imported.status === 'idle') return <ListingSkeleton />
      if (imported.status === 'error') {
        return (
          <div className="rounded-xl bg-rose-50 p-3 text-xs leading-5 text-rose-700 ring-1 ring-rose-100">
            <p>{imported.error}</p>
            <Button variant="secondary" size="sm" className="mt-2" onClick={loadImported}>
              重试
            </Button>
          </div>
        )
      }
      if (imported.items.length === 0) {
        return (
          <EmptyState
            icon="📦"
            title="还没有导入房源"
            description="自有房源模式只分析你导入的数据。先去我的工作台导入候选房源，再回来做地图分析。"
            action={
              <Button size="sm" onClick={() => navigate('/workspace')}>
                去导入房源
              </Button>
            }
          />
        )
      }
      if (listings.length === 0) {
        return <EmptyState icon="🔍" title="没有匹配的导入房源" description="换个关键词，或清空筛选查看全部导入房源。" />
      }
      return null
    }

    if (search.status === 'idle') {
      return (
        <EmptyState
          icon="🗺️"
          title="正在准备房源数据"
          description={`默认展示${city}最新采集的房源；输入需求可让 Agent 深度检索，或点击地图任意位置搜索周边。`}
        />
      )
    }
    if (search.status === 'loading') {
      return (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-xs text-ink-500">
            <Spinner className="h-3.5 w-3.5" />
            {search.engine === 'agent' ? 'Agent 正在解析需求并深度检索…' : `正在加载${city}最新采集房源…`}
          </p>
          <ListingSkeleton />
        </div>
      )
    }
    if (search.status === 'error') {
      return (
        <div className="rounded-xl bg-rose-50 p-3 text-xs leading-5 text-rose-700 ring-1 ring-rose-100">
          <p>{search.error}</p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={handleRetry}>
            重试
          </Button>
        </div>
      )
    }
    if (needsClarification) {
      return (
        <div className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-800 ring-1 ring-amber-100">
          <p className="font-medium">需要补充信息</p>
          <p className="mt-1">{result?.summary || '当前描述不足以定位目标区域。'}</p>
          <p className="mt-1 text-amber-700">试试补充具体地点（如小区、地铁站、公司地址）和预算，再重新搜索。</p>
        </div>
      )
    }
    if (listings.length === 0) {
      return (
        <EmptyState
          icon="🏠"
          title="没有找到匹配房源"
          description="试试扩大搜索半径、更换目标位置，或放宽预算与户型条件。"
        />
      )
    }
    return null
  }

  const showList = isImportMode
    ? imported.status === 'ready' && listings.length > 0
    : search.status === 'ready' && !needsClarification && listings.length > 0

  return (
    <div className="relative h-screen w-full overflow-hidden bg-ink-50">
      {/* ---------- 全屏地图 ---------- */}
      <div ref={containerRef} className="absolute inset-0 z-0" role="application" aria-label={`${city}房源地图`} />

      {!mapReady && !mapError && (
        <div className="absolute inset-0 z-10 flex items-center justify-center overflow-hidden bg-ink-50">
          <div className="bg-grid bg-grid-fade absolute inset-0" aria-hidden="true" />
          <LoadingBlock text="正在加载高德地图…" className="relative py-0" />
        </div>
      )}
      {mapError && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-ink-50">
          <EmptyState
            icon="🛰️"
            title="地图加载失败"
            description="请检查网络或高德地图 Key 配置后刷新页面重试。"
          />
        </div>
      )}

      {/* ---------- 锚点/参考点面板 ---------- */}
      {(refPoints.length > 0 || anchors.length > 0) && (
        <div className="glass-strong absolute bottom-6 right-4 z-30 w-56 rounded-2xl p-3 shadow-float">
          <p className="text-xs font-medium text-ink-800">地图标记</p>
          <div className="mt-2 space-y-1.5 text-xs text-ink-500">
            {refPoints.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span>📍 临时参考点 × {refPoints.length}</span>
                <button
                  type="button"
                  onClick={() => setRefPoints([])}
                  className="rounded-full px-2 py-0.5 text-orange-500 transition hover:bg-orange-500/10"
                >
                  一键清除
                </button>
              </div>
            )}
            {anchors.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span>🏠 常用地点 × {anchors.length}</span>
                <button
                  type="button"
                  disabled={clearingAnchors}
                  onClick={() => setConfirmClearAnchors(true)}
                  className="rounded-full px-2 py-0.5 text-rose-500 transition hover:bg-rose-500/10 disabled:opacity-50"
                >
                  全部删除
                </button>
              </div>
            )}
          </div>
          <p className="mt-1.5 text-[10px] leading-4 text-ink-300">临时参考点切换城市后自动清空；常用地点跨城市保留。</p>
        </div>
      )}

      {/* 清空常用地点确认 */}
      <Modal
        open={confirmClearAnchors}
        onClose={() => setConfirmClearAnchors(false)}
        title="删除全部常用地点"
        size="sm"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setConfirmClearAnchors(false)}>
              取消
            </Button>
            <Button variant="danger" size="sm" loading={clearingAnchors} onClick={clearSavedAnchors}>
              确认删除
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-ink-600">
          将删除全部 {anchors.length} 个常用地点（家/公司等标记），删除后房源详情的通勤分析与「到家/到公司」查询将不可用，需重新在地图上标记。确定继续吗？
        </p>
      </Modal>

      {/* ---------- 顶部悬浮条 ---------- */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-3 p-3 sm:p-4">
        <div className="pointer-events-auto glass-strong flex h-11 min-w-0 items-center gap-1.5 rounded-full pl-1.5 pr-3 shadow-float">
          <Link
            to="/cities"
            aria-label="返回城市选择"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-500 transition hover:bg-white/[0.08] hover:text-white"
          >
            <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden="true">
              <path
                fillRule="evenodd"
                d="M17 10a.75.75 0 0 1-.75.75H5.612l4.158 3.96a.75.75 0 1 1-1.04 1.08l-5.5-5.25a.75.75 0 0 1 0-1.08l5.5-5.25a.75.75 0 1 1 1.04 1.08L5.612 9.25H16.25A.75.75 0 0 1 17 10Z"
                clipRule="evenodd"
              />
            </svg>
          </Link>
          <Link to="/" aria-label="Renti Agent 首页" className="shrink-0">
            <BrandMark className="h-7 w-7" />
          </Link>
          <h1 className="ml-1 truncate font-display text-sm font-semibold text-ink-900">{city}</h1>
          <div className="relative shrink-0" ref={citySwitcherRef}>
            <button
              type="button"
              onClick={toggleCitySwitcher}
              aria-label="切换城市"
              aria-expanded={citySwitcherOpen}
              className="flex h-6 w-6 items-center justify-center rounded-full text-ink-400 transition hover:bg-white/[0.08] hover:text-white"
            >
              <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
                  clipRule="evenodd"
                />
              </svg>
            </button>
            {citySwitcherOpen && (
              <div className="glass-strong absolute left-0 top-9 z-40 w-44 rounded-xl p-1.5 shadow-float">
                <input
                  value={citySearch}
                  onChange={(event) => setCitySearch(event.target.value)}
                  placeholder="搜索城市…"
                  autoFocus
                  className="mb-1 w-full rounded-lg border-0 bg-black/30 px-2.5 py-1.5 text-xs text-ink-900 ring-1 ring-inset ring-white/10 placeholder:text-ink-300 focus:ring-brand-500/80"
                  aria-label="搜索城市"
                />
                <div className="max-h-56 overflow-y-auto scrollbar-thin">
                  {switchableCities.length === 0 && (
                    <p className="px-2.5 py-2 text-xs text-ink-400">正在加载…</p>
                  )}
                  {switchableCities
                    .filter((item) => !citySearch.trim() || item.name.includes(citySearch.trim()))
                    .map((item) => {
                      const disabled = !isImportMode && item.status !== 'available'
                      return (
                        <button
                          key={item.name}
                          type="button"
                          disabled={disabled}
                          onClick={() => switchCity(item.name)}
                          title={disabled ? '该城市数据源尚未接入，暂不可检索' : undefined}
                          className={[
                            'block w-full rounded-lg px-2.5 py-1.5 text-left text-xs transition',
                            item.name === city
                              ? 'bg-brand-600 font-medium text-white'
                              : disabled
                                ? 'cursor-not-allowed opacity-40 text-ink-400/70 hover:bg-transparent'
                                : 'text-ink-600 hover:bg-ink-100 hover:text-ink-900',
                          ].join(' ')}
                        >
                          <span className="block truncate">{item.name}</span>
                          {disabled && (
                            <span className="block truncate text-[10px] leading-4 text-ink-400/50">数据准备中 · 不可检索</span>
                          )}
                        </button>
                      )
                    })}
                  {switchableCities.length > 0 &&
                    switchableCities.filter((item) => !citySearch.trim() || item.name.includes(citySearch.trim())).length === 0 && (
                      <p className="px-2.5 py-2 text-xs text-ink-400">没有匹配的已开通城市</p>
                    )}
                </div>
              </div>
            )}
          </div>
          <Badge tone={isImportMode ? 'warning' : 'brand'} className="shrink-0">
            {isImportMode ? '自有房源' : '平台房源'}
          </Badge>
        </div>

        {entryNotice && (
          <div className="pointer-events-auto glass-strong absolute left-1/2 top-16 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-xs text-ink-700 shadow-float animate-fade-in">
            <span>
              {entryNotice === 'located'
                ? `已根据你的位置打开${city}站`
                : entryNotice === 'last'
                  ? `已打开你上次浏览的${city}站`
                  : `已为你打开${city}站`}
              ，点击城市名旁的箭头可切换城市。
            </span>
            <button
              type="button"
              onClick={() => setEntryNotice('')}
              aria-label="关闭提示"
              className="rounded-full p-0.5 text-ink-400 transition hover:text-white"
            >
              ×
            </button>
          </div>
        )}

        {mapPick && (
          <div className="pointer-events-auto glass-strong absolute left-1/2 top-16 z-40 w-64 -translate-x-1/2 rounded-2xl p-3 shadow-float animate-fade-in">
            <p className="mb-2 text-xs font-medium text-ink-800">把这个位置用作：</p>
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={searchFromPick}
                className="block w-full rounded-xl bg-brand-600 px-3 py-2 text-left text-xs font-medium text-white transition hover:brightness-110"
              >
                🔍 搜索目标点（查周边房源）
              </button>
              <button
                type="button"
                onClick={addReferencePoint}
                disabled={refPoints.length >= 6}
                className="block w-full rounded-xl bg-orange-500/90 px-3 py-2 text-left text-xs font-medium text-white transition hover:brightness-110 disabled:opacity-50"
              >
                📍 临时参考点（智能查询时分析距离，最多 6 个）
              </button>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  disabled={anchorSaving}
                  onClick={() => saveAnchorFromPick('家')}
                  className="rounded-xl bg-white/[0.06] px-2 py-2 text-xs text-ink-700 ring-1 ring-white/10 transition hover:ring-amber-400/50"
                >
                  🏠 家
                </button>
                <button
                  type="button"
                  disabled={anchorSaving}
                  onClick={() => saveAnchorFromPick('公司')}
                  className="rounded-xl bg-white/[0.06] px-2 py-2 text-xs text-ink-700 ring-1 ring-white/10 transition hover:ring-amber-400/50"
                >
                  🏢 公司
                </button>
                <button
                  type="button"
                  disabled={anchorSaving}
                  onClick={() => setCustomAnchorOpen((open) => !open)}
                  className="rounded-xl bg-white/[0.06] px-2 py-2 text-xs text-ink-700 ring-1 ring-white/10 transition hover:ring-amber-400/50"
                >
                  ⭐ 其他
                </button>
              </div>
              {customAnchorOpen && (
                <div className="flex gap-1.5">
                  <input
                    value={customAnchorLabel}
                    onChange={(event) => setCustomAnchorLabel(event.target.value)}
                    placeholder="如：健身房、学校"
                    className="min-w-0 flex-1 rounded-xl border-0 bg-black/30 px-2.5 py-1.5 text-xs text-ink-900 ring-1 ring-inset ring-white/10 placeholder:text-ink-300 focus:ring-brand-500/80"
                  />
                  <button
                    type="button"
                    disabled={anchorSaving || !customAnchorLabel.trim()}
                    onClick={() => saveAnchorFromPick(customAnchorLabel.trim())}
                    className="shrink-0 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-medium text-white transition hover:brightness-110 disabled:opacity-50"
                  >
                    保存
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setMapPick(null)}
                className="block w-full rounded-xl px-3 py-1.5 text-center text-xs text-ink-400 transition hover:text-ink-700"
              >
                取消
              </button>
            </div>
            <p className="mt-1.5 text-[10px] leading-4 text-ink-400">
              标记的锚点会立即保存到常用地点，供 AI 搜索与详情通勤分析使用。
            </p>
          </div>
        )}

        <div className="pointer-events-auto relative shrink-0" ref={menuRef}>
          {authStatus === 'authenticated' && user ? (
            <>
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                aria-label="用户菜单"
                aria-expanded={menuOpen}
                className="glass-strong flex h-11 items-center gap-2 rounded-full py-1 pl-1.5 pr-3 shadow-float transition hover:ring-white/25"
              >
                <span
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-gradient text-xs font-semibold text-white shadow-glow"
                  aria-hidden="true"
                >
                  {avatarChar}
                </span>
                <span className="hidden max-w-[7rem] truncate text-xs font-medium text-ink-700 sm:block">{nickname}</span>
              </button>
              {menuOpen && (
                <div className="glass-strong absolute right-0 mt-2 w-40 overflow-hidden rounded-2xl py-1.5 shadow-float animate-fade-in">
                  <Link
                    to="/workspace"
                    onClick={() => setMenuOpen(false)}
                    className="block px-4 py-2 text-sm text-ink-700 transition hover:bg-white/[0.06] hover:text-white"
                  >
                    我的工作台
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="block w-full px-4 py-2 text-left text-sm text-rose-700 transition hover:bg-rose-500/10"
                  >
                    退出登录
                  </button>
                </div>
              )}
            </>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => navigate('/login')}>
              登录
            </Button>
          )}
        </div>
      </div>

      {/* ---------- 左侧悬浮工作面板 ---------- */}
      <div
        className={[
          'pointer-events-none absolute bottom-4 top-[4.25rem] z-20 flex flex-col gap-3 sm:top-[4.75rem]',
          panelOpen
            ? 'left-3 w-[calc(100%-1.5rem)] max-w-[400px] sm:left-4'
            : 'left-0 w-12 items-start justify-center',
        ].join(' ')}
      >
        {panelOpen ? (
          <>
            {/* 搜索命令条 */}
            <div className="pointer-events-auto glass-strong rounded-2xl p-3.5 shadow-float">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-500">
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-cyan-300 animate-pulse-glow" aria-hidden="true" />
                  {isImportMode ? '筛选导入房源' : 'Agent 深度找房'}
                </h2>
                <button
                  type="button"
                  onClick={() => setPanelOpen(false)}
                  aria-label="收起查询面板"
                  aria-expanded={panelOpen}
                  className="rounded-full p-1.5 text-ink-400 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <svg
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="h-4 w-4 transition-transform duration-300"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d="M12.78 14.78a.75.75 0 0 1-1.06 0l-4.25-4.25a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 1 1 1.06 1.06L9.06 10l3.72 3.72a.75.75 0 0 1 0 1.06Z"
                      clipRule="evenodd"
                    />
                  </svg>
                </button>
              </div>
              <SearchPanel
                value={queryText}
                onChange={setQueryText}
                onAgentSearch={() => runSearch()}
                onKeywordSearch={() => runKeywordSearch()}
                loading={searchLoading}
                isImportMode={isImportMode}
                city={city}
              />
            </div>

            {/* 结果面板 */}
          <div className="pointer-events-auto glass-strong flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl shadow-float">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 scrollbar-thin">
              {isImportMode && (
                <div className="rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-800 ring-1 ring-amber-100">
                  当前仅分析你导入的房源，不会查询平台房源库。
                </div>
              )}

              {actionError && (
                <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-100">{actionError}</p>
              )}

              {/* 摘要 / agent 意图 / 警告 / 步骤条（仅平台模式且有结果时） */}
              {!isImportMode && search.status === 'ready' && result?.summary && !needsClarification && (
                <p className="rounded-xl bg-sky-700/10 px-3 py-2.5 text-xs leading-5 text-ink-800 ring-1 ring-sky-700/20">
                  {result.summary}
                </p>
              )}

              {!isImportMode && search.engine === 'agent' && agentIntent && (
                <div className="flex flex-wrap gap-1.5" aria-label="Agent 解析意图">
                  {Number.isFinite(toNumber(readField(agentIntent, 'budgetMax', 'budget_max'))) && (
                    <Badge tone="brand">预算 ≤ {formatPrice(readField(agentIntent, 'budgetMax', 'budget_max'))}</Badge>
                  )}
                  {agentIntent.layout && <Badge>户型 {agentIntent.layout}</Badge>}
                  {Number.isFinite(toNumber(agentIntent.confidence)) && (
                    <Badge tone={toNumber(agentIntent.confidence) >= 0.7 ? 'success' : 'warning'}>
                      置信度 {Math.round(toNumber(agentIntent.confidence) * 100)}%
                    </Badge>
                  )}
                  {(Array.isArray(agentIntent.preferences) ? agentIntent.preferences : []).slice(0, 2).map((pref) => (
                    <Badge key={pref} tone="info">
                      {pref}
                    </Badge>
                  ))}
                </div>
              )}

              {!isImportMode && warnings.length > 0 && (
                <ul className="space-y-1 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-800 ring-1 ring-amber-100">
                  {warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}

              {!isImportMode && <ToolTraceBar trace={result?.toolTrace} />}

              {!isImportMode && search.status === 'ready' && search.engine === 'agent' && !needsClarification && (
                <RequirementSummary
                  parsed={result?.parsed}
                  radius={radius}
                  onRadiusChange={handleRadiusChange}
                  sort={sort}
                  onSortChange={setSort}
                  disabled={searchLoading}
                />
              )}

              {renderResultsBody()}

              {showList && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-xs font-medium text-ink-500">
                      共 {totalCount} 条 · {safePage}/{totalPages} 页
                    </p>
                    <div
                      className="inline-flex rounded-full bg-black/30 p-0.5 ring-1 ring-inset ring-white/[0.06]"
                      role="group"
                      aria-label="地图 marker 范围"
                    >
                      {[
                        { value: 'page', label: '当前页' },
                        { value: 'all', label: '本次结果' },
                      ].map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => setMarkerScope(option.value)}
                          aria-pressed={markerScope === option.value}
                          className={[
                            'rounded-full px-2.5 py-1 text-xs font-medium transition',
                            markerScope === option.value
                              ? 'bg-white/[0.12] text-white shadow-sm'
                              : 'text-ink-500 hover:text-ink-800',
                          ].join(' ')}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-3">
                    {pagedListings.map((item) => (
                      <RecommendationCard
                        key={item.id}
                        item={item}
                        active={selectedId === item.id}
                        favorite={favoriteIds.has(item.id)}
                        onSelect={handleSelectListing}
                        onDetail={(listing) => navigate(`/property/${encodeURIComponent(listing.id)}${isImportMode ? '?source=user_import' : ''}`)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                    ))}
                  </div>

                  {totalPages > 1 && (
                    <Pagination
                      page={safePage}
                      totalPages={totalPages}
                      total={totalCount}
                      onChange={changePage}
                      pageSize={pageSize}
                      pageSizeOptions={[5, 20, 50, 100]}
                      onPageSizeChange={(size) => {
                        setPageSizeOverride(size)
                        setPage(1)
                      }}
                      className="pb-2"
                    />
                  )}
                </>
              )}
            </div>
          </div>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            aria-label="展开查询面板"
            aria-expanded={panelOpen}
            className="pointer-events-auto glass-strong flex min-h-48 w-16 flex-col items-center justify-center gap-3 rounded-r-2xl border-l-0 px-3 py-5 text-sm font-bold text-ink-900 shadow-float ring-1 ring-sky-700/25 transition hover:w-[4.5rem] hover:text-sky-800 hover:ring-sky-700/45"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-gradient text-white shadow-glow" aria-hidden="true">
              <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5">
                <path
                  fillRule="evenodd"
                  d="M7.22 5.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 1 1-1.06-1.06L10.94 10 7.22 6.28a.75.75 0 0 1 0-1.06Z"
                  clipRule="evenodd"
                />
              </svg>
            </span>
            <span className="[writing-mode:vertical-rl]">展开找房</span>
            {listings.length > 0 && (
              <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-brand-gradient px-1.5 font-mono text-[11px] font-semibold text-white shadow-sm">
                {listings.length}
              </span>
            )}
          </button>
        )}
      </div>

      {/* ---------- 状态提示 ---------- */}
      {(searchLoading || resolvingPoint) && (
        <div className="glass-strong absolute left-1/2 top-16 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-xs font-medium text-ink-800 shadow-float sm:top-[4.75rem]">
          <Spinner className="h-3.5 w-3.5" />
          {resolvingPoint ? '正在解析地图选点…' : search.engine === 'agent' ? 'Agent 深度搜索中…' : '正在加载最新采集房源…'}
        </div>
      )}

      {isImportMode && mapReady && (
        <div className="glass-strong absolute bottom-6 left-1/2 z-10 -translate-x-1/2 rounded-full px-4 py-2 text-xs font-medium text-amber-700 shadow-float">
          自有房源模式：地图仅展示你导入的房源
        </div>
      )}

      {!isImportMode && mapReady && search.status === 'idle' && !searchLoading && !resolvingPoint && (
        <div className="glass-strong absolute bottom-6 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-xs text-ink-600 shadow-float">
          <span className="relative flex h-2 w-2" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-cyan-300" />
          </span>
          点击地图任意位置，以该点为中心搜索周边房源
        </div>
      )}
    </div>
  )
}

export default CityWorkspacePage
