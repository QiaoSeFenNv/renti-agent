import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import Badge from '../components/ui/Badge.jsx'
import Button from '../components/ui/Button.jsx'
import Card, { CardBody, CardHeader } from '../components/ui/Card.jsx'
import { EmptyState, LoadingBlock } from '../components/ui/Feedback.jsx'
import TextField, { SelectField } from '../components/ui/Input.jsx'
import Modal from '../components/ui/Modal.jsx'
import SiteLayout from '../layouts/SiteLayout.jsx'
import { listEnabledCities } from '../features/city/entryCity.js'
import { listingService, searchService } from '../services/searchService.js'
import { userService } from '../services/userService.js'
import Pagination from '../features/admin/components/Pagination.jsx'

const TABS = [
  { key: 'favorites', label: '收藏' },
  { key: 'history', label: '搜索历史' },
  { key: 'imports', label: '导入房源' },
  { key: 'invites', label: '邀请码' },
  { key: 'notifications', label: '通知' },
  { key: 'settings', label: '账号设置' },
]

const formatTime = (value) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('zh-CN', { hour12: false })
}

/* ---------------- 收藏 ---------------- */

function FavoritesTab() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [favorites, setFavorites] = useState([])
  const [pendingRemove, setPendingRemove] = useState(null)
  const [removing, setRemoving] = useState(false)
  const [removeError, setRemoveError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await userService.getFavorites()
      setFavorites(Array.isArray(data?.favorites) ? data.favorites : [])
    } catch (err) {
      setError(err.message || '收藏列表加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const confirmRemove = async () => {
    if (!pendingRemove) return
    setRemoving(true)
    setRemoveError('')
    try {
      await userService.removeFavorite(pendingRemove.listingId)
      setFavorites((list) => list.filter((item) => item.listingId !== pendingRemove.listingId))
      setPendingRemove(null)
    } catch (err) {
      setRemoveError(err.message || '取消收藏失败')
    } finally {
      setRemoving(false)
    }
  }

  if (loading) return <LoadingBlock text="正在加载收藏…" />
  if (error) {
    return (
      <EmptyState
        icon="⚠️"
        title="收藏加载失败"
        description={error}
        action={<Button variant="secondary" size="sm" onClick={load}>重试</Button>}
      />
    )
  }
  if (favorites.length === 0) {
    return (
      <EmptyState
        icon="⭐"
        title="还没有收藏的房源"
        description="在城市工作台的推荐结果里点击收藏，会同步到这里。"
        action={<Button size="sm" onClick={() => navigate('/cities')}>去找房</Button>}
      />
    )
  }

  return (
    <>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {favorites.map((item) => {
          const listing = item.listing || {}
          const image = listingService.proxyImageUrl(listing.image)
          const price = listing.price || listing.rent_price
          const location =
            listing.location ||
            [listing.district, listing.business_area, listing.community].filter(Boolean).join(' · ')
          return (
            <li key={item.listingId}>
              <Card className="cel-ink flex h-full flex-col overflow-hidden rounded-lg bg-surface shadow-ink">
                <button
                  type="button"
                  className="text-left"
                  onClick={() => navigate(`/property/${encodeURIComponent(item.listingId)}`, { state: { from: 'user-workspace' } })}
                  aria-label={`查看房源详情：${listing.title || item.listingId}`}
                >
                  <div className="h-36 w-full border-b-2 border-abyss bg-ink-100">
                    {image ? (
                      <img
                        src={image}
                        alt={listing.title || '房源图片'}
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-2xl text-ink-300" aria-hidden="true">
                        🏠
                      </div>
                    )}
                  </div>
                  <div className="px-4 pt-3">
                    <p className="line-clamp-1 text-sm font-semibold text-ink-900">
                      {listing.title || '未命名房源'}
                    </p>
                    <p className="mt-1 line-clamp-1 text-xs text-ink-500">{location || '位置信息待补充'}</p>
                    {price && <p className="mt-1.5 font-mono text-sm font-semibold text-brand-300">{price}</p>}
                  </div>
                </button>
                <div className="cel-chat-bullet mt-auto flex items-center justify-between border-t-2 border-abyss px-4 pb-3 pt-2.5">
                  <span className="text-xs text-ink-400">收藏于 {formatTime(item.createdAt)}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setRemoveError('')
                      setPendingRemove(item)
                    }}
                    aria-label={`取消收藏：${listing.title || item.listingId}`}
                  >
                    取消收藏
                  </Button>
                </div>
              </Card>
            </li>
          )
        })}
      </ul>

      <Modal
        open={Boolean(pendingRemove)}
        onClose={() => setPendingRemove(null)}
        title="取消收藏"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingRemove(null)}>
              保留
            </Button>
            <Button variant="danger" loading={removing} onClick={confirmRemove}>
              确认取消
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-600">
          确定取消收藏「{pendingRemove?.listing?.title || pendingRemove?.listingId}」吗？取消后需要重新在工作台收藏。
        </p>
        {removeError && <p className="mt-2 text-sm text-rose-600">{removeError}</p>}
      </Modal>
    </>
  )
}

/* ---------------- 搜索历史 ---------------- */

function HistoryTab() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [history, setHistory] = useState([])
  const [clearOpen, setClearOpen] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [clearError, setClearError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await userService.getHistory()
      setHistory(Array.isArray(data?.history) ? data.history : [])
    } catch (err) {
      setError(err.message || '搜索历史加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const confirmClear = async () => {
    setClearing(true)
    setClearError('')
    try {
      await userService.clearHistory()
      setHistory([])
      setClearOpen(false)
    } catch (err) {
      setClearError(err.message || '清空失败')
    } finally {
      setClearing(false)
    }
  }

  const openHistory = (entry) => {
    const city = localStorage.getItem('renti.lastCity') || '上海'
    navigate(`/city/${encodeURIComponent(city)}?q=${encodeURIComponent(entry.queryText || '')}`)
  }

  if (loading) return <LoadingBlock text="正在加载搜索历史…" />
  if (error) {
    return (
      <EmptyState
        icon="⚠️"
        title="搜索历史加载失败"
        description={error}
        action={<Button variant="secondary" size="sm" onClick={load}>重试</Button>}
      />
    )
  }
  if (history.length === 0) {
    return <EmptyState icon="🕘" title="暂无搜索历史" description="在城市工作台完成一次搜索后会记录在这里。" />
  }

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-xs text-ink-400">共 {history.length} 条 · 点击任意记录以相同条件重新搜索</p>
        <Button variant="secondary" size="sm" onClick={() => setClearOpen(true)}>
          清空历史
        </Button>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {history.map((entry) => (
          <li key={entry.id} className="min-w-0">
            <button
              type="button"
              onClick={() => openHistory(entry)}
              aria-label={`重新搜索：${entry.queryText || entry.centerLabel || '历史查询'}`}
              className="cel-ink group w-full rounded-lg bg-surface px-4 py-3 text-left shadow-ink transition hover:-translate-y-0.5 hover:border-track"
            >
              <p className="truncate text-sm font-semibold text-ink-900">
                {entry.queryText || entry.centerLabel || '历史查询'}
              </p>
              <p className="mt-1.5 flex items-center gap-2 text-[11px] text-ink-500">
                <span className="cel-chat-bullet inline-block h-1.5 w-1.5 rounded-full" aria-hidden="true" />
                {entry.centerLabel && <span className="truncate">{entry.centerLabel}</span>}
                <span className="shrink-0">{entry.resultCount ?? 0} 条</span>
                <span className="ml-auto shrink-0">{formatTime(entry.createdAt)}</span>
              </p>
            </button>
          </li>
        ))}
      </ul>

      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空搜索历史"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setClearOpen(false)}>
              取消
            </Button>
            <Button variant="danger" loading={clearing} onClick={confirmClear}>
              确认清空
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-600">将删除全部 {history.length} 条搜索历史，操作不可恢复。</p>
        {clearError && <p className="mt-2 text-sm text-rose-600">{clearError}</p>}
      </Modal>
    </>
  )
}

/* ---------------- 导入房源 ---------------- */

function ImportsTab() {
  const [city, setCity] = useState(localStorage.getItem('renti.lastCity') || '上海')
  const [cityOptions, setCityOptions] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [listings, setListings] = useState([])

  const [importMode, setImportMode] = useState('form')
  const [importState, setImportState] = useState({ status: 'idle', message: '' })
  const [preview, setPreview] = useState('')
  const [extractState, setExtractState] = useState({ status: 'idle', message: '' })
  const emptyForm = {
    title: '',
    rentPrice: '',
    layout: '',
    rentType: '整租',
    areaSqm: '',
    district: '',
    community: '',
    image: '',
    longitude: '',
    latitude: '',
    nearbyPois: [],
  }
  const [form, setForm] = useState(emptyForm)
  const [geo, setGeo] = useState({ status: 'idle', message: '' })
  const [clearOpen, setClearOpen] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [clearError, setClearError] = useState('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [pendingDelete, setPendingDelete] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [enrichState, setEnrichState] = useState({ status: 'idle', message: '', warnings: [] })
  const [editId, setEditId] = useState(null)

  /** 城市下拉框选项：全部已开通城市（导入自有房源无限制） */
  useEffect(() => {
    let cancelled = false
    listEnabledCities()
      .then((names) => {
        if (!cancelled) setCityOptions(Array.isArray(names) ? names : [])
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const setField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    // 地址相关字段变化后，旧的定位结果不再可信
    if (key === 'community' || key === 'district') setGeo({ status: 'idle', message: '' })
  }

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await userService.getImportedListings(city, page, pageSize, keyword.trim())
      setListings(Array.isArray(data?.listings) ? data.listings : [])
      setTotal(Number(data?.total) || 0)
      setTotalPages(Number(data?.totalPages) || 0)
    } catch (err) {
      setError(err.message || '导入房源加载失败')
    } finally {
      setLoading(false)
    }
  }, [city, page, pageSize, keyword])

  useEffect(() => {
    load()
  }, [load])

  /** 关键词检索：重置到第 1 页后重新加载 */
  const handleKeywordSearch = () => {
    setPage(1)
  }

  /** 编辑某条导入房源：回填到导入表单（imp- 前缀 id 会触发 update） */
  const handleEdit = (item) => {
    setEditId(item.listingId)
    const listing = item.listing || item
    setForm({
      title: listing.title || '',
      rentPrice: String(listing.rentPrice || listing.rent_price || ''),
      layout: listing.layout || '',
      rentType: listing.rentType || '整租',
      areaSqm: String(listing.areaSqm || ''),
      district: listing.district || '',
      community: listing.community || '',
      image: listing.image || '',
      longitude: listing.longitude ? String(listing.longitude) : '',
      latitude: listing.latitude ? String(listing.latitude) : '',
      nearbyPois: listing.nearbyPois || [],
    })
    setImportMode('form')
    setGeo({ status: 'idle', message: '' })
    setImportState({ status: 'idle', message: '已载入该房源，修改后点「导入房源」即更新。' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const confirmDelete = async () => {
    if (!pendingDelete) return
    setDeleting(true)
    setDeleteError('')
    try {
      const data = await userService.deleteImportedListing(pendingDelete.listingId)
      if (data?.ok === false) throw new Error(data?.summary || '删除失败')
      setPendingDelete(null)
      // 删的是当前页最后一条时回退一页，避免空页
      if (listings.length <= 1 && page > 1) setPage((p) => p - 1)
      else load()
    } catch (err) {
      setDeleteError(err.message || '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  /** AI 智能补全：LLM 调地图/POI 工具补齐坐标、行政区、周边配套，结果填回表单供审核 */
  const handleEnrich = async () => {
    const hasAny = [form.title, form.community, form.district].some((v) => String(v || '').trim())
    if (!hasAny) {
      setEnrichState({ status: 'error', message: '请至少填写标题或小区 / 地址，再执行 AI 补全。', warnings: [] })
      return
    }
    setEnrichState({ status: 'loading', message: '', warnings: [] })
    try {
      const data = await userService.enrichImported(form, city)
      if (data?.ok === false) throw new Error(data?.summary || 'AI 补全失败')
      const enriched = data?.enriched || {}
      // 只回填工具真正补出的字段，保留用户已填值
      setForm((prev) => ({
        ...prev,
        longitude: prev.longitude || enriched.longitude || '',
        latitude: prev.latitude || enriched.latitude || '',
        district: prev.district || enriched.district || '',
        community: prev.community || enriched.community || '',
        nearbyPois: enriched.nearbyPois || prev.nearbyPois || [],
      }))
      setGeo({ status: 'success', message: `已补全坐标（${Number(enriched.longitude)?.toFixed?.(4) ?? ''}, ${Number(enriched.latitude)?.toFixed?.(4) ?? ''}）与 ${enriched.nearbyPois?.length ?? 0} 个周边配套。` })
      setEnrichState({
        status: 'success',
        message: data?.summary || 'AI 补全完成，请核对后导入。',
        warnings: Array.isArray(enriched._warnings) ? enriched._warnings : [],
      })
    } catch (err) {
      setEnrichState({ status: 'error', message: err?.message || 'AI 补全失败，请稍后重试。', warnings: [] })
    }
  }

  /** 读取本地图片 → base64 预览（服务端不做落盘，base64 直接透传识图 API） */
  const handlePickImage = (event) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setExtractState({ status: 'error', message: '请选择图片文件。' })
      return
    }
    setExtractState({ status: 'idle', message: '' })
    setPreview('')
    const reader = new FileReader()
    reader.onload = () => setPreview(String(reader.result || ''))
    reader.readAsDataURL(file)
  }

  const handleResetImage = () => {
    setPreview('')
    setExtractState({ status: 'idle', message: '' })
    const input = document.getElementById('import-image')
    if (input) input.value = ''
  }

  /** 图片识别：base64 直传识图号池，提取字段回填表单（用户核对后手动导入） */
  const handleExtract = async () => {
    if (!preview) {
      setExtractState({ status: 'error', message: '请先选择一张房源截图。' })
      return
    }
    setExtractState({ status: 'loading', message: '' })
    try {
      const data = await userService.extractFromImage({ image: preview, city })
      if (data?.ok === false) throw new Error(data?.summary || '图片识别失败')
      const fields = data?.fields || {}
      const text = (k) => (fields[k] == null ? '' : String(fields[k]).trim())
      const price = Number(text('rentPrice'))
      const area = Number(text('areaSqm'))
      const prev = form
      setForm((current) => ({
        ...current,
        title: current.title || text('title') || form.title,
        rentPrice: current.rentPrice || (Number.isFinite(price) && price > 0 ? String(price) : ''),
        layout: current.layout || text('layout'),
        rentType: current.rentType || text('rentType') || '整租',
        areaSqm: current.areaSqm || (Number.isFinite(area) && area > 0 ? String(area) : ''),
        district: current.district || text('district'),
        community: current.community || text('community'),
      }))
      setExtractState({
        status: 'success',
        message: '识别完成，已把可读字段填入下方表单，请核对修改后点「导入房源」。',
      })
      if (typeof prev.title !== 'string' && !prev.title) {
        setImportMode('form')
      }
      setImportMode('form')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setExtractState({ status: 'error', message: err.message || '图片识别失败，请稍后重试。' })
    }
  }

  /** 高德地理编码：行政区 + 小区/地址 → 经纬度 */
  const resolveCoordinates = async () => {
    const community = form.community.trim()
    if (!community) {
      setGeo({ status: 'error', message: '请先填写小区 / 地址，再查询坐标。' })
      return null
    }
    setGeo({ status: 'loading', message: '' })
    try {
      const data = await searchService.geocode({
        city,
        address: [form.district.trim(), community].filter(Boolean).join(''),
        community,
      })
      const location = data?.location || {}
      const lng = Number(location.longitude)
      const lat = Number(location.latitude)
      if (data?.ok && Number.isFinite(lng) && Number.isFinite(lat)) {
        setForm((prev) => ({
          ...prev,
          longitude: String(lng),
          latitude: String(lat),
          district: prev.district || location.district || '',
        }))
        setGeo({ status: 'success', message: `已定位：${location.label || community}（${lng.toFixed(6)}, ${lat.toFixed(6)}）` })
        return { longitude: lng, latitude: lat }
      }
      setGeo({ status: 'error', message: data?.summary || '未能定位该地址，可手动填写经纬度。' })
      return null
    } catch (err) {
      setGeo({ status: 'error', message: err.message || '坐标查询失败，可手动填写经纬度。' })
      return null
    }
  }

  const handleFormImport = async (event) => {
    event.preventDefault()
    const title = form.title.trim()
    const community = form.community.trim()
    if (!title || !community) {
      setImportState({ status: 'error', message: '请至少填写「标题」和「小区 / 地址」。' })
      return
    }
    setImportState({ status: 'loading', message: '' })

    // 未填坐标时自动调用高德定位一次；失败也允许导入，只是地图上无法标点
    let longitude = Number(form.longitude)
    let latitude = Number(form.latitude)
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
      const resolved = await resolveCoordinates()
      if (resolved) {
        longitude = resolved.longitude
        latitude = resolved.latitude
      }
    }
    const hasCoords = Number.isFinite(longitude) && Number.isFinite(latitude)

    const rentPrice = Number(form.rentPrice)
    const areaSqm = Number(form.areaSqm)
    if (!(Number.isFinite(rentPrice) && rentPrice > 0)) {
      setImportState({ status: 'error', message: '请填写月租金（必填），再导入。' })
      return
    }
    const listing = {
      id: editId || `my-${Date.now().toString(36)}`,
      title,
      community,
      district: form.district.trim(),
      location: [form.district.trim(), community].filter(Boolean).join(' · '),
      rentType: form.rentType,
    }
    if (Number.isFinite(rentPrice) && rentPrice > 0) {
      listing.rentPrice = rentPrice
      listing.price = `${rentPrice} 元/月`
    }
    if (form.layout.trim()) listing.layout = form.layout.trim()
    if (Number.isFinite(areaSqm) && areaSqm > 0) listing.areaSqm = areaSqm
    if (form.image.trim()) listing.image = form.image.trim()
    if (hasCoords) {
      listing.longitude = longitude
      listing.latitude = latitude
      listing.position = [longitude, latitude]
    }
    if (Array.isArray(form.nearbyPois) && form.nearbyPois.length > 0) {
      listing.nearbyPois = form.nearbyPois
    }

    if (!hasCoords) {
      setImportState({ status: 'error', message: '未能获取到位置坐标。请点「AI 补全」自动定位，或手动填写经纬度后再导入。' })
      return
    }

    try {
      const data = await userService.saveImportedListing({ city, listing })
      if (data?.ok === false) {
        const fields = data.fieldErrors && typeof data.fieldErrors === 'object' ? Object.values(data.fieldErrors) : []
        const fieldMsg = fields.filter(Boolean).join('；')
        throw new Error(`${data.summary || '导入失败'}${fieldMsg ? `：${fieldMsg}` : ''}`)
      }
      setImportState({
        status: 'success',
        message: '导入成功，该房源可在「自有房源」模式与详情页查看，AI 分析与问答直接可用。',
      })
      setForm((prev) => ({ ...emptyForm, district: prev.district, rentType: prev.rentType }))
      setEditId(null)
      setGeo({ status: 'idle', message: '' })
      load()
    } catch (err) {
      setImportState({ status: 'error', message: err.message || '导入失败，请稍后重试。' })
    }
  }

  const confirmClear = async () => {
    setClearing(true)
    setClearError('')
    try {
      await userService.clearImportedListings(city)
      setListings([])
      setClearOpen(false)
    } catch (err) {
      setClearError(err.message || '清空失败')
    } finally {
      setClearing(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* 城市选择 */}
      <Card>
        <CardBody className="flex flex-wrap items-end gap-3">
          <SelectField
            label="城市"
            value={city}
            onChange={(event) => setCity(event.target.value)}
            className="w-48"
          >
            {cityOptions.length === 0 && <option value={city}>{city}</option>}
            {cityOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </SelectField>
          <p className="text-xs text-ink-400">导入的房源按城市隔离，当前查看：{city}</p>
        </CardBody>
      </Card>

      {/* 导入表单 */}
      <Card>
        <CardHeader
          title="导入自有房源"
          description={
            importMode === 'form'
              ? '逐项填写房源信息，自动调用高德地图解析经纬度；导入后可在地图工作台「自有房源」模式标点分析。'
              : '上传房源截图，AI 识别图上信息并回填下方表单；图片不上传服务器，直接走识图接口识别。'
          }
          actions={
            <div
              className="inline-flex gap-1 rounded-lg bg-surface p-1"
              role="group"
              aria-label="导入方式"
            >
              {[
                { value: 'form', label: '表单录入' },
                { value: 'image', label: '图片识别' },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => {
                    setImportMode(option.value)
                    setImportState({ status: 'idle', message: '' })
                  }}
                  aria-pressed={importMode === option.value}
                  className={[
                    'cel-chip rounded-md px-3 py-1 text-xs font-medium transition',
                    importMode === option.value ? 'cel-chip-active' : 'cel-chip-idle',
                  ].join(' ')}
                >
                  {option.label}
                </button>
              ))}
            </div>
          }
        />
        <CardBody>
          {importMode === 'form' ? (
            <form onSubmit={handleFormImport} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <TextField
                  label="标题 *"
                  value={form.title}
                  onChange={(e) => setField('title', e.target.value)}
                  placeholder="如：新华路两室一厅 近地铁"
                />
                <TextField
                  label="租金（元/月）"
                  type="number"
                  min="0"
                  value={form.rentPrice}
                  onChange={(e) => setField('rentPrice', e.target.value)}
                  placeholder="6500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <TextField
                  label="户型"
                  value={form.layout}
                  onChange={(e) => setField('layout', e.target.value)}
                  placeholder="2室1厅"
                />
                <SelectField label="出租方式" value={form.rentType} onChange={(e) => setField('rentType', e.target.value)}>
                  <option value="整租">整租</option>
                  <option value="合租">合租</option>
                </SelectField>
                <TextField
                  label="面积（㎡）"
                  type="number"
                  min="0"
                  value={form.areaSqm}
                  onChange={(e) => setField('areaSqm', e.target.value)}
                  placeholder="58"
                />
                <TextField
                  label="行政区"
                  value={form.district}
                  onChange={(e) => setField('district', e.target.value)}
                  placeholder="徐汇"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                <TextField
                  label="小区 / 地址 *"
                  value={form.community}
                  onChange={(e) => setField('community', e.target.value)}
                  placeholder="如：新华壹村 或 新华路 200 弄"
                  hint="用于高德地图定位，越具体定位越准"
                />
                <Button
                  type="button"
                  variant="secondary"
                  className="sm:mt-8"
                  loading={geo.status === 'loading'}
                  onClick={resolveCoordinates}
                >
                  查询坐标
                </Button>
                <Button
                  type="button"
                  className="sm:mt-8 !bg-[linear-gradient(135deg,#1678c2_0%,#0f9aa8_100%)]"
                  loading={enrichState.status === 'loading'}
                  onClick={handleEnrich}
                >
                  ✨ AI 智能补全
                </Button>
              </div>
              {geo.message && (
                <p
                  className={['text-xs', geo.status === 'success' ? 'text-emerald-600' : 'text-amber-600'].join(' ')}
                  role="status"
                >
                  {geo.message}
                </p>
              )}
              {enrichState.message && (
                <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.06]">
                  <p
                    className={['text-xs leading-5', enrichState.status === 'error' ? 'text-rose-500' : 'text-emerald-600'].join(' ')}
                    role="status"
                  >
                    {enrichState.message}
                  </p>
                  {enrichState.warnings.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5">
                      {enrichState.warnings.map((warn, index) => (
                        <li key={index} className="text-xs text-amber-500">· {warn}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <TextField
                  label="经度"
                  value={form.longitude}
                  onChange={(e) => setField('longitude', e.target.value)}
                  placeholder="121.4737"
                />
                <TextField
                  label="纬度"
                  value={form.latitude}
                  onChange={(e) => setField('latitude', e.target.value)}
                  placeholder="31.2304"
                />
                <TextField
                  label="图片 URL（可选）"
                  value={form.image}
                  onChange={(e) => setField('image', e.target.value)}
                  className="col-span-2 sm:col-span-1"
                  placeholder="https://…"
                />
              </div>
              {importState.message && (
                <p
                  className={[
                    'text-sm',
                    importState.status === 'success' ? 'text-emerald-600' : 'text-rose-600',
                  ].join(' ')}
                  role="status"
                >
                  {importState.message}
                </p>
              )}
              <div className="flex justify-end gap-2">
                {editId && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => {
                    setEditId(null)
                    setForm((prev) => ({ ...emptyForm, district: prev.district, rentType: prev.rentType }))
                    setImportState({ status: 'idle', message: '' })
                  }}>
                    取消编辑
                  </Button>
                )}
                <Button type="submit" loading={importState.status === 'loading'}>
                  导入房源
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <label
                htmlFor="import-image"
                className="cel-field field-surface flex min-h-[8rem] w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-field)] border-2 border-dashed border-abyss px-4 py-6 text-center transition hover:border-track hover:shadow-fresnel"
              >
                <input
                  id="import-image"
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={handlePickImage}
                />
                <span className="text-2xl" aria-hidden="true">🖼️</span>
                <span className="text-sm text-ink-600">点击选择房源截图（JPG / PNG）</span>
                <span className="text-xs text-ink-400">
                  图片只在浏览器内转 base64 直达识图接口，不会上传到本服务器
                </span>
              </label>

              {preview && (
                <div className="flex items-start gap-4">
                  <img
                    src={preview}
                    alt="房源截图预览"
                    className="h-32 w-48 shrink-0 rounded-lg border-2 border-abyss object-cover shadow-fresnel"
                  />
                  <div className="flex h-32 flex-col items-start justify-center gap-2">
                    <p className="text-xs text-ink-400">已选择 1 张图片，点识别后字段会回填到下方表单</p>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={extractState.status === 'loading'}
                      onClick={handleExtract}
                    >
                      ✨ 识别房源信息
                    </Button>
                    <Button size="sm" variant="ghost" onClick={handleResetImage}>
                      重新选择
                    </Button>
                  </div>
                </div>
              )}

              {(extractState.message || importState.message) && (
                <p
                  className={[
                    'text-sm',
                    (extractState.status === 'success' || importState.status === 'success')
                      ? 'text-emerald-600'
                      : 'text-rose-600',
                  ].join(' ')}
                  role="status"
                >
                  {extractState.message || importState.message}
                </p>
              )}

              <div className="flex justify-end">
                <Button size="sm" variant="secondary" onClick={() => setImportMode('form')}>
                  手动核对 / 补全
                </Button>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      {/* 列表 */}
      <Card>
        <CardHeader
          title={`已导入房源（共 ${total} 条）`}
          actions={
            total > 0 && (
              <Button variant="secondary" size="sm" onClick={() => setClearOpen(true)}>
                清空本城市
              </Button>
            )
          }
        />
        <CardBody>
          <form
            className="mb-4 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              handleKeywordSearch()
            }}
          >
            <TextField
              label="关键词检索（标题 / 小区 / 行政区 / 商圈）"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="例如：新华路 或 徐汇"
              className="min-w-64 flex-1"
            />
            <Button type="submit" size="sm" disabled={!keyword.trim()}>
              检索
            </Button>
            {keyword && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => { setKeyword(''); setPage(1) }}
              >
                清除
              </Button>
            )}
          </form>
          {loading ? (
            <LoadingBlock text="正在加载导入房源…" className="py-10" />
          ) : error ? (
            <EmptyState
              icon="⚠️"
              title="导入房源加载失败"
              description={error}
              className="py-10"
              action={<Button variant="secondary" size="sm" onClick={load}>重试</Button>}
            />
          ) : listings.length === 0 ? (
            <EmptyState
              icon="📥"
              title={keyword ? '未检索到匹配的导入房源' : '该城市暂无导入房源'}
              description={keyword
                ? '换个关键词试试，检索覆盖标题/小区/行政区/商圈。'
                : '通过上方表单导入自有候选房源，即可在 user_import 模式下分析。'}
              className="py-10"
            />
          ) : (
            <ul className="divide-y divide-ink-100">
              {listings.map((item) => {
                const listing = item.listing || item
                const title = listing.title || item.listingId
                const meta = [listing.price, listing.location, listing.community, listing.layout]
                  .filter(Boolean).join(' · ')
                return (
                  <li key={item.listingId} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink-900">{title}</p>
                      <p className="mt-0.5 truncate text-xs text-ink-500">{meta || '—'}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="mr-1 text-xs text-ink-400">{formatTime(item.createdAt)}</span>
                      <Button size="sm" variant="ghost" onClick={() => handleEdit(item)}>编辑</Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => { setDeleteError(''); setPendingDelete(item) }}
                        aria-label={`删除：${title}`}
                      >
                        删除
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {!loading && !error && totalPages > 1 && (
            <div className="mt-4">
              <Pagination
                page={page}
                pageSize={pageSize}
                total={total}
                totalPages={totalPages}
                onChange={(next) => setPage(next)}
                onPageSizeChange={(next) => { setPageSize(next); setPage(1) }}
                pageSizeOptions={[10, 20, 50]}
              />
            </div>
          )}
        </CardBody>
      </Card>

      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空导入房源"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setClearOpen(false)}>
              取消
            </Button>
            <Button variant="danger" loading={clearing} onClick={confirmClear}>
              确认清空
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-600">
          将删除「{city}」下全部 {total} 条导入房源，操作不可恢复。
        </p>
        {clearError && <p className="mt-2 text-sm text-rose-600">{clearError}</p>}
      </Modal>

      <Modal
        open={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(null)}
        title="删除导入房源"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingDelete(null)}>
              取消
            </Button>
            <Button variant="danger" loading={deleting} onClick={confirmDelete}>
              确认删除
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-600">
          确定删除「{pendingDelete?.listing?.title || pendingDelete?.listingId}」吗？该房源及其向量索引将被移除，操作不可恢复。
        </p>
        {deleteError && <p className="mt-2 text-sm text-rose-600">{deleteError}</p>}
      </Modal>
    </div>
  )
}

/* ---------------- 邀请码 ---------------- */

function InvitesTab() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [codes, setCodes] = useState([])
  const [remainingToday, setRemainingToday] = useState(0)
  const [generating, setGenerating] = useState(false)
  const [genError, setGenError] = useState('')
  const [flash, setFlash] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await userService.getInviteCodes()
      setCodes(Array.isArray(data?.codes) ? data.codes : [])
      setRemainingToday(Number(data?.remainingToday) || 0)
    } catch (err) {
      setError(err.message || '邀请码加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const handleGenerate = async () => {
    setGenerating(true)
    setGenError('')
    setFlash('')
    try {
      const data = await userService.createInviteCode()
      if (data?.ok === false) {
        setGenError(data.summary || data.message || '生成失败')
        return
      }
      setRemainingToday(Number(data.remainingToday) ?? Math.max(0, remainingToday - 1))
      setFlash(`邀请码已生成：${data.code}`)
      load()
    } catch (err) {
      setGenError(err.message || '生成失败，请稍后重试')
    } finally {
      setGenerating(false)
    }
  }

  if (loading) return <LoadingBlock text="正在加载邀请码…" />
  if (error) {
    return (
      <EmptyState
        icon="⚠️"
        title="邀请码加载失败"
        description={error}
        action={<Button variant="secondary" size="sm" onClick={load}>重试</Button>}
      />
    )
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardBody>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm text-ink-500">
                今日还可生成 <span className="font-semibold text-ink-900">{remainingToday}</span> 个邀请码（每日上限 3 个）
              </p>
              <p className="mt-1 text-xs text-ink-400">将邀请码分享给朋友，对方注册时填入即可加入平台。</p>
            </div>
            <Button onClick={handleGenerate} loading={generating} disabled={remainingToday <= 0}>
              生成邀请码
            </Button>
          </div>
          {genError && <p className="mt-3 text-sm text-rose-600">{genError}</p>}
          {flash && <p className="mt-3 rounded-xl bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-700">{flash}</p>}
        </CardBody>
      </Card>

      {codes.length === 0 ? (
        <EmptyState icon="🎟️" title="还没有邀请码" description="点击上方按钮生成你的第一个邀请码。" />
      ) : (
        <ul className="space-y-2">
          {codes.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 rounded-lg bg-surface px-4 py-3 ring-1 ring-white/[0.06]">
              <div className="min-w-0">
                <p className="font-mono text-base font-semibold tracking-widest text-ink-900">{item.code}</p>
                <p className="mt-0.5 text-xs text-ink-400">
                  生成于 {formatTime(new Date(item.createdAt * 1000).toISOString())}
                  {item.expiresAt ? ` · 有效至 ${formatTime(new Date(item.expiresAt * 1000).toISOString())}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(item.code)
                  setFlash('已复制到剪贴板')
                }}
                className="shrink-0 rounded-full px-3 py-1 text-xs font-medium text-brand-300 transition hover:bg-brand-500/10"
              >
                复制
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ---------------- 通知 ---------------- */

function NotificationsTab() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notifications, setNotifications] = useState([])
  const [actionError, setActionError] = useState('')
  const [markingAll, setMarkingAll] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await userService.getNotifications()
      setNotifications(Array.isArray(data?.notifications) ? data.notifications : [])
    } catch (err) {
      setError(err.message || '通知加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const markRead = async (id) => {
    setActionError('')
    try {
      await userService.readNotification(id)
      setNotifications((list) =>
        list.map((item) => (item.id === id ? { ...item, isRead: true } : item)),
      )
    } catch (err) {
      setActionError(err.message || '标记已读失败')
    }
  }

  const markAllRead = async () => {
    setMarkingAll(true)
    setActionError('')
    try {
      await userService.readAllNotifications()
      setNotifications((list) => list.map((item) => ({ ...item, isRead: true })))
    } catch (err) {
      setActionError(err.message || '全部已读失败')
    } finally {
      setMarkingAll(false)
    }
  }

  if (loading) return <LoadingBlock text="正在加载通知…" />
  if (error) {
    return (
      <EmptyState
        icon="⚠️"
        title="通知加载失败"
        description={error}
        action={<Button variant="secondary" size="sm" onClick={load}>重试</Button>}
      />
    )
  }
  if (notifications.length === 0) {
    return <EmptyState icon="🔔" title="暂无通知" description="平台公告与城市上线消息会出现在这里。" />
  }

  const unread = notifications.filter((item) => !item.isRead).length
  const toneMap = { info: 'info', success: 'success', warning: 'warning' }

  return (
    <>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-ink-500">未读 {unread} 条</p>
        <Button variant="secondary" size="sm" loading={markingAll} disabled={unread === 0} onClick={markAllRead}>
          全部已读
        </Button>
      </div>
      {actionError && <p className="mb-3 text-sm text-rose-600">{actionError}</p>}
      <ul className="space-y-3">
        {notifications.map((item) => (
          <li key={item.id}>
            <div
              className={[
                'rounded-2xl bg-surface p-4 shadow-card ring-1',
                item.isRead ? 'ring-white/[0.06] opacity-70' : 'ring-brand-400/40',
              ].join(' ')}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {!item.isRead && <span className="h-2 w-2 rounded-full bg-brand-500" aria-hidden="true" />}
                  <p className="text-sm font-semibold text-ink-900">{item.title}</p>
                  {item.tone && <Badge tone={toneMap[item.tone] || 'neutral'}>{item.tone}</Badge>}
                </div>
                <span className="text-xs text-ink-400">{formatTime(item.createdAt)}</span>
              </div>
              {item.body && <p className="mt-2 text-sm leading-6 text-ink-600">{item.body}</p>}
              {!item.isRead && (
                <div className="mt-2 flex justify-end">
                  <Button variant="ghost" size="sm" onClick={() => markRead(item.id)} aria-label={`标记已读：${item.title}`}>
                    标记已读
                  </Button>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

/* ---------------- 账号设置 ---------------- */

/** 第三方自定义协议选项（对齐后端 LlmGateway） */
const LLM_PROTOCOL_OPTIONS = [
  { value: 'openai', label: 'OpenAI Chat Completions' },
  { value: 'openai-responses', label: 'OpenAI Responses API' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'gemini', label: 'Google Gemini' },
  { value: 'azure', label: 'Azure OpenAI' },
  { value: 'ollama', label: 'Ollama 本地' },
]

/** Ollama 本地无需 Key，其余协议需要 */
const isKeylessProtocol = (protocol) => protocol === 'ollama'

function SettingsTab() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState(null)
  const [vendors, setVendors] = useState([])
  const [saveState, setSaveState] = useState({ status: 'idle', message: '' })
  const [llmTesting, setLlmTesting] = useState(false)
  const [llmTestResult, setLlmTestResult] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await userService.getSettings()
      setSettings(data?.settings || {})
      setVendors(Array.isArray(data?.llmVendors) ? data.llmVendors : [])
    } catch (err) {
      setError(err.message || '设置加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const updateField = (key, value) => {
    setSettings((current) => ({ ...current, [key]: value }))
  }

  /** 切换模式：vendor↔custom，清空对方模式才用得到的字段，避免脏数据 */
  const switchLlmMode = (mode) => {
    setSettings((current) => {
      const next = { ...current, personalLlmMode: mode }
      if (mode === 'vendor') {
        // 进入常见厂家：用首个预设回填 protocol/baseUrl，保留 Key/Model
        const first = vendors[0]
        if (first) {
          next.personalLlmVendor = first.value
          next.personalLlmProvider = first.protocol
          next.personalLlmBaseUrl = first.baseUrl
          if (!next.personalLlmModel && first.models?.[0]) next.personalLlmModel = first.models[0]
        }
      } else {
        // 进入第三方自定义：保留 Key/Model，清空 vendor 关联（protocol 留作自定义协议起点）
        next.personalLlmVendor = ''
        if (!next.personalLlmProvider) next.personalLlmProvider = 'openai'
        next.personalLlmBaseUrl = ''
      }
      return next
    })
  }

  /** 选择常见厂家：同步 protocol/baseUrl，模型回填预设首项（若当前模型不在预设内） */
  const selectVendor = (vendorValue) => {
    const preset = vendors.find((v) => v.value === vendorValue)
    if (!preset) return
    setSettings((current) => {
      const modelInList = preset.models?.includes(current?.personalLlmModel)
      return {
        ...current,
        personalLlmVendor: vendorValue,
        personalLlmProvider: preset.protocol,
        personalLlmBaseUrl: preset.baseUrl,
        personalLlmModel: modelInList ? current.personalLlmModel : (preset.models?.[0] || ''),
      }
    })
  }

  const handleSave = async (event) => {
    event.preventDefault()
    setSaveState({ status: 'loading', message: '' })
    try {
      await userService.updateSettings(settings)
      setSaveState({ status: 'success', message: '个人 LLM 配置已保存。' })
    } catch (err) {
      setSaveState({ status: 'error', message: err.message || '保存失败，请稍后重试。' })
    }
  }

  const handleTestLlm = async () => {
    setLlmTesting(true)
    setLlmTestResult(null)
    try {
      const data = await userService.testPersonalLlm()
      setLlmTestResult(data)
    } catch (err) {
      setLlmTestResult({ ok: false, summary: err.message || '测试失败' })
    } finally {
      setLlmTesting(false)
    }
  }

  if (loading) return <LoadingBlock text="正在加载设置…" />
  if (error) {
    return (
      <EmptyState
        icon="⚠️"
        title="设置加载失败"
        description={error}
        action={<Button variant="secondary" size="sm" onClick={load}>重试</Button>}
      />
    )
  }

  const llmMode = settings?.personalLlmMode === 'custom' ? 'custom' : 'vendor'
  const vendorPreset = vendors.find((v) => v.value === settings?.personalLlmVendor)
  const currentProtocol = settings?.personalLlmProvider ?? 'openai'
  const keyless = llmMode === 'custom' && isKeylessProtocol(currentProtocol)

  return (
    <div className="space-y-6">
      {/* 个人 LLM 配置 */}
      <Card className="cel-ink rounded-lg bg-surface shadow-ink">
        <CardHeader
          title="个人 LLM"
          description="接入你自己的 LLM，AI 补全、问答、评估等将使用你所填的服务（不计平台额度）。"
          actions={
            <div
              className="inline-flex gap-1 rounded-lg bg-surface p-1"
              role="group"
              aria-label="个人 LLM 分类"
            >
              {[
                { value: 'vendor', label: '常见厂家' },
                { value: 'custom', label: '第三方自定义' },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => switchLlmMode(option.value)}
                  aria-pressed={llmMode === option.value}
                  className={[
                    'cel-chip rounded-md px-3 py-1 text-xs font-medium transition',
                    llmMode === option.value ? 'cel-chip-active' : 'cel-chip-idle',
                  ].join(' ')}
                >
                  {option.label}
                </button>
              ))}
            </div>
          }
        />
        <CardBody>
          <form onSubmit={handleSave} className="space-y-4">
            {llmMode === 'vendor' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  label="厂家选择"
                  value={settings?.personalLlmVendor ?? ''}
                  onChange={(event) => selectVendor(event.target.value)}
                >
                  <option value="">请选择厂家…</option>
                  {vendors.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </SelectField>
                <TextField
                  label="API Key"
                  type="password"
                  autoComplete="off"
                  value={settings?.personalLlmApiKey ?? ''}
                  placeholder="sk-…"
                  onChange={(event) => updateField('personalLlmApiKey', event.target.value)}
                />
                <TextField
                  label="模型名"
                  value={settings?.personalLlmModel ?? ''}
                  placeholder="如 deepseek-chat（自行填写）"
                  hint="请填写该厂家实际可用的模型名"
                  onChange={(event) => updateField('personalLlmModel', event.target.value)}
                />
                <TextField
                  label="Base URL"
                  value={vendorPreset?.baseUrl ?? ''}
                  readOnly
                  hint="由所选厂家预设，不可修改"
                  placeholder="选择厂家后自动填入"
                />
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  label="接口协议"
                  value={currentProtocol}
                  onChange={(event) => updateField('personalLlmProvider', event.target.value)}
                >
                  {LLM_PROTOCOL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </SelectField>
                <TextField
                  label={keyless ? 'API Key（本地无需）' : 'API Key'}
                  type="password"
                  autoComplete="off"
                  value={settings?.personalLlmApiKey ?? ''}
                  placeholder={keyless ? 'Ollama 本地无需填写' : 'sk-…'}
                  onChange={(event) => updateField('personalLlmApiKey', event.target.value)}
                  hint={keyless ? 'Ollama 本地服务默认无鉴权，可留空' : undefined}
                />
                <TextField
                  label="Base URL"
                  value={settings?.personalLlmBaseUrl ?? ''}
                  placeholder="https://api.example.com"
                  onChange={(event) => updateField('personalLlmBaseUrl', event.target.value)}
                />
                <TextField
                  label="模型名"
                  value={settings?.personalLlmModel ?? ''}
                  placeholder={currentProtocol === 'azure' ? '部署名 deployment' : 'deepseek-chat'}
                  onChange={(event) => updateField('personalLlmModel', event.target.value)}
                />
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" loading={saveState.status === 'loading'}>
                保存配置
              </Button>
              <Button type="button" variant="secondary" loading={llmTesting} onClick={handleTestLlm}>
                测试连通
              </Button>
              <span className="text-[11px] text-ink-400">{keyless ? '本地调用不消耗 token' : '测试将消耗少量 token'}</span>
            </div>
            {llmTestResult && (
              <div
                className={[
                  'rounded-lg border-2 border-abyss px-3 py-2 text-xs',
                  llmTestResult.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700',
                ].join(' ')}
                role="status"
              >
                {llmTestResult.summary || (llmTestResult.ok ? '个人 LLM 连通正常。' : '个人 LLM 连通失败。')}
              </div>
            )}
            {saveState.message && (
              <p
                className={[
                  'text-sm',
                  saveState.status === 'success' ? 'text-emerald-600' : 'text-rose-600',
                ].join(' ')}
                role="status"
              >
                {saveState.message}
              </p>
            )}
            <p className="text-[11px] leading-4 text-amber-600/90">
              安全提示：Key 仅保存在你的账户设置中并随你的请求发往模型服务商；请使用限额子 Key，
              使用完毕后记得在服务商侧轮换或删除，并可随时清空此处配置。
            </p>
          </form>
        </CardBody>
      </Card>
    </div>
  )
}

/* ---------------- 页面主体 ---------------- */

/**
 * 我的工作台：收藏 / 搜索历史 / 导入房源 / 通知 / 账号设置 Tab 布局。
 */
function UserWorkspacePage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const activeTab = TABS.some((tab) => tab.key === tabParam) ? tabParam : 'favorites'

  const selectTab = (key) => {
    setSearchParams(key === 'favorites' ? {} : { tab: key }, { replace: true })
  }

  return (
    <SiteLayout>
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="animate-fade-up">
          <p className="font-mono text-xs uppercase tracking-[0.3em] text-brand-400">Dashboard</p>
          <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-ink-900">我的工作台</h1>
          <p className="mt-2 text-sm text-ink-500">管理收藏、搜索历史、导入房源与个人偏好。</p>
        </div>

        <div
          className="mt-6 flex gap-1 overflow-x-auto rounded-full bg-surface/80 p-1 shadow-card ring-1 ring-white/[0.08] backdrop-blur sm:inline-flex"
          role="tablist"
          aria-label="工作台分区"
        >
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              onClick={() => selectTab(tab.key)}
              className={[
                'shrink-0 rounded-full px-4 py-2 text-sm font-medium transition-colors',
                activeTab === tab.key
                  ? 'bg-brand-gradient text-white shadow-glow'
                  : 'text-ink-500 hover:bg-white/[0.06] hover:text-ink-900',
              ].join(' ')}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="mt-6" role="tabpanel" aria-label={TABS.find((tab) => tab.key === activeTab)?.label}>
          {activeTab === 'favorites' && <FavoritesTab />}
          {activeTab === 'history' && <HistoryTab />}
          {activeTab === 'imports' && <ImportsTab />}
          {activeTab === 'invites' && <InvitesTab />}
          {activeTab === 'notifications' && <NotificationsTab />}
          {activeTab === 'settings' && <SettingsTab />}
        </div>
      </div>
    </SiteLayout>
  )
}

export default UserWorkspacePage
