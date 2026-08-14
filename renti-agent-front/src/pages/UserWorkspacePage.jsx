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

const TABS = [
  { key: 'favorites', label: '收藏' },
  { key: 'history', label: '搜索历史' },
  { key: 'imports', label: '导入房源' },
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
              <Card hover className="flex h-full flex-col overflow-hidden">
                <button
                  type="button"
                  className="text-left"
                  onClick={() => navigate(`/property/${encodeURIComponent(item.listingId)}`, { state: { from: 'user-workspace' } })}
                  aria-label={`查看房源详情：${listing.title || item.listingId}`}
                >
                  <div className="h-36 w-full bg-ink-100">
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
                <div className="mt-auto flex items-center justify-between px-4 pb-3 pt-2">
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
  const [jsonText, setJsonText] = useState('')
  const [importState, setImportState] = useState({ status: 'idle', message: '' })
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
  }
  const [form, setForm] = useState(emptyForm)
  const [geo, setGeo] = useState({ status: 'idle', message: '' })
  const [clearOpen, setClearOpen] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [clearError, setClearError] = useState('')
  const [semanticQuery, setSemanticQuery] = useState('')
  const [semanticSearching, setSemanticSearching] = useState(false)
  const [semanticResults, setSemanticResults] = useState([])
  const [semanticMessage, setSemanticMessage] = useState('')
  const [semanticError, setSemanticError] = useState(false)
  const [enrichState, setEnrichState] = useState({ status: 'idle', message: '', warnings: [] })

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
      const data = await userService.getImportedListings(city)
      setListings(Array.isArray(data?.listings) ? data.listings : [])
    } catch (err) {
      setError(err.message || '导入房源加载失败')
    } finally {
      setLoading(false)
    }
  }, [city])

  useEffect(() => {
    load()
  }, [load])

  /** 语义检索自己的导入房源（复用平台房源检索逻辑，仅数据源换成独立库 + ownerUserId 隔离） */
  const handleSemanticSearch = async () => {
    const query = semanticQuery.trim()
    if (!query || semanticSearching) return
    setSemanticSearching(true)
    setSemanticError(false)
    setSemanticMessage('')
    try {
      const data = await userService.searchImportedListings(query, city, 10)
      if (data?.ok === false) throw new Error(data?.summary || '检索失败')
      const matches = Array.isArray(data?.matches) ? data.matches : []
      setSemanticResults(matches)
      setSemanticMessage(`检索到 ${matches.length} 套你的导入房源。`)
      if (matches.length === 0) setSemanticMessage('没有检索到匹配的导入房源，换个描述试试。')
    } catch (err) {
      setSemanticError(true)
      setSemanticMessage(err?.message || '语义检索失败，请稍后重试。')
      setSemanticResults([])
    } finally {
      setSemanticSearching(false)
    }
  }

  const clearSemanticSearch = () => {
    setSemanticQuery('')
    setSemanticResults([])
    setSemanticMessage('')
    setSemanticError(false)
  }

  /** 列表展示：有语义检索结果时展示结果，否则展示全量导入 */
  const displayedListings = semanticResults.length > 0 ? semanticResults : listings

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

  const handleImport = async (event) => {
    event.preventDefault()
    let parsed
    try {
      parsed = JSON.parse(jsonText)
    } catch {
      setImportState({ status: 'error', message: 'JSON 格式不正确，请检查后重试。' })
      return
    }
    setImportState({ status: 'loading', message: '' })
    try {
      const items = Array.isArray(parsed) ? parsed : [parsed]
      for (const listing of items) {
        // eslint-disable-next-line no-await-in-loop
        const data = await userService.saveImportedListing({ city, listing })
        if (data?.ok === false) {
          const fields = data.fieldErrors && typeof data.fieldErrors === 'object' ? Object.values(data.fieldErrors) : []
          const fieldMsg = fields.filter(Boolean).join('；')
          throw new Error(`${data.summary || '导入失败'}${fieldMsg ? `：${fieldMsg}` : ''}`)
        }
      }
      setImportState({ status: 'success', message: `成功导入 ${items.length} 条房源。` })
      setJsonText('')
      load()
    } catch (err) {
      setImportState({ status: 'error', message: err.message || '导入失败，请稍后重试。' })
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
      id: `my-${Date.now().toString(36)}`,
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
              : '支持单个对象或数组，字段建议包含 id / title / price / location / longitude / latitude / image。'
          }
          actions={
            <div
              className="inline-flex shrink-0 rounded-full bg-black/30 p-0.5 ring-1 ring-inset ring-white/[0.06]"
              role="group"
              aria-label="导入方式"
            >
              {[
                { value: 'form', label: '表单录入' },
                { value: 'json', label: 'JSON 导入' },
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
                    'rounded-full px-3 py-1 text-xs font-medium transition',
                    importMode === option.value
                      ? 'bg-white/[0.12] text-white shadow-sm'
                      : 'text-ink-500 hover:text-ink-800',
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
              <div className="flex justify-end">
                <Button type="submit" loading={importState.status === 'loading'}>
                  导入房源
                </Button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleImport} className="space-y-3">
              <label htmlFor="import-json" className="sr-only">
                房源 JSON
              </label>
              <textarea
                id="import-json"
                value={jsonText}
                onChange={(event) => setJsonText(event.target.value)}
                rows={6}
                placeholder='{"id": "demo-1", "title": "两室一厅", "price": "6500 元/月", "location": "徐汇区"}'
                className="w-full rounded-xl border-0 bg-black/30 px-3.5 py-3 font-mono text-xs text-ink-900 ring-1 ring-inset ring-white/10 transition placeholder:text-ink-300 focus:bg-black/45 focus:ring-2 focus:ring-brand-500/80"
              />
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
              <div className="flex justify-end">
                <Button type="submit" loading={importState.status === 'loading'} disabled={!jsonText.trim()}>
                  导入房源
                </Button>
              </div>
            </form>
          )}
        </CardBody>
      </Card>

      {/* 列表 */}
      <Card>
        <CardHeader
          title={`已导入房源（${listings.length}）`}
          actions={
            listings.length > 0 && (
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
              handleSemanticSearch()
            }}
          >
            <TextField
              label="语义检索自己的导入房源"
              value={semanticQuery}
              onChange={(event) => setSemanticQuery(event.target.value)}
              placeholder="例如：张江 2 室 5000 以内"
              className="min-w-64 flex-1"
            />
            <Button type="submit" size="sm" loading={semanticSearching} disabled={!semanticQuery.trim() || semanticSearching}>
              检索
            </Button>
            {semanticQuery && (
              <Button type="button" size="sm" variant="ghost" onClick={clearSemanticSearch}>
                清除
              </Button>
            )}
          </form>
          {semanticMessage && (
            <p className={['mb-3 text-xs leading-5', semanticError ? 'text-rose-600' : 'text-emerald-600'].join(' ')}>
              {semanticMessage}
            </p>
          )}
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
          ) : displayedListings.length === 0 ? (
            <EmptyState
              icon="📥"
              title={semanticQuery ? '未检索到匹配的导入房源' : '该城市暂无导入房源'}
              description={semanticQuery
                ? '换个描述试试，检索只覆盖你自己的导入房源。'
                : '通过上方 JSON 表单导入自有候选房源，即可在 user_import 模式下分析。'}
              className="py-10"
            />
          ) : (
            <ul className="divide-y divide-ink-100">
              {displayedListings.map((item) => {
                // 语义检索结果结构与全量列表不同：match 是平铺字段，列表是 {listing, createdAt}
                const isMatch = item.score !== undefined
                const title = item.title || item.listing?.title || item.listingId
                const meta = isMatch
                  ? [item.community, item.layout, item.rentPrice ? `${item.rentPrice}元` : ''].filter(Boolean).join(' · ')
                  : [item.listing?.price, item.listing?.location].filter(Boolean).join(' · ')
                return (
                  <li key={item.listingId} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink-900">{title}</p>
                      <p className="mt-0.5 truncate text-xs text-ink-500">{meta || '—'}</p>
                    </div>
                    <span className="shrink-0 text-xs text-ink-400">
                      {isMatch ? `相关度 ${Math.round((item.score || 0) * 100)}%` : formatTime(item.createdAt)}
                    </span>
                  </li>
                )
              })}
            </ul>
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
          将删除「{city}」下全部 {listings.length} 条导入房源，操作不可恢复。
        </p>
        {clearError && <p className="mt-2 text-sm text-rose-600">{clearError}</p>}
      </Modal>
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

const SORT_OPTIONS = [
  { value: 'score_desc', label: '综合评分优先' },
  { value: 'price_asc', label: '价格从低到高' },
]
const MAP_STYLES = [
  { value: 'normal', label: '标准' },
  { value: 'light', label: '浅色' },
]
const ANALYSIS_FOCUS = [
  { value: 'balanced', label: '均衡' },
  { value: 'commute', label: '通勤优先' },
  { value: 'price', label: '价格优先' },
  { value: 'amenities', label: '配套优先' },
]

function SettingsTab() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState(null)
  const [modelOptions, setModelOptions] = useState([])
  const [pageSizeOptions, setPageSizeOptions] = useState([5, 10])
  const [llmQuota, setLlmQuota] = useState(null)
  const [llmModelOptions, setLlmModelOptions] = useState([])
  const [saveState, setSaveState] = useState({ status: 'idle', message: '' })

  const [pwd, setPwd] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [pwdErrors, setPwdErrors] = useState({})
  const [pwdState, setPwdState] = useState({ status: 'idle', message: '' })

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await userService.getSettings()
      setSettings(data?.settings || {})
      setModelOptions(Array.isArray(data?.modelOptions) ? data.modelOptions : [])
      setLlmQuota(data?.llmQuota || null)
      setLlmModelOptions(Array.isArray(data?.llmModelOptions) ? data.llmModelOptions : [])
      if (Array.isArray(data?.listingPageSizeOptions) && data.listingPageSizeOptions.length > 0) {
        setPageSizeOptions(data.listingPageSizeOptions)
      }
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

  const handleSave = async (event) => {
    event.preventDefault()
    setSaveState({ status: 'loading', message: '' })
    try {
      await userService.updateSettings(settings)
      setSaveState({ status: 'success', message: '设置已保存。' })
    } catch (err) {
      setSaveState({ status: 'error', message: err.message || '保存失败，请稍后重试。' })
    }
  }

  const handleChangePassword = async (event) => {
    event.preventDefault()
    const errors = {}
    if (!pwd.currentPassword) errors.currentPassword = '请输入当前密码'
    if (pwd.newPassword.length < 10) {
      errors.newPassword = '新密码至少 10 位'
    } else if (!/[A-Za-z]/.test(pwd.newPassword) || !/\d/.test(pwd.newPassword)) {
      errors.newPassword = '新密码需同时包含字母和数字'
    }
    if (pwd.confirmPassword !== pwd.newPassword) errors.confirmPassword = '两次输入的新密码不一致'
    setPwdErrors(errors)
    if (Object.keys(errors).length > 0) return

    setPwdState({ status: 'loading', message: '' })
    try {
      const data = await userService.changePassword(pwd)
      if (data && data.ok === false) {
        setPwdErrors(data.fieldErrors || {})
        setPwdState({ status: 'error', message: data.summary || '修改失败，请稍后重试。' })
        return
      }
      setPwd({ currentPassword: '', newPassword: '', confirmPassword: '' })
      setPwdState({ status: 'success', message: '密码已更新。' })
    } catch (err) {
      setPwdErrors(err?.payload?.fieldErrors || {})
      setPwdState({ status: 'error', message: err.message || '修改失败，请稍后重试。' })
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

  return (
    <div className="space-y-6">
      {/* 工作台偏好：地图与列表行为 */}
      <Card>
        <CardHeader title="工作台偏好" description="影响城市工作台的地图与列表默认行为。" />
        <CardBody>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <SelectField
                label="默认排序"
                value={settings?.defaultSort ?? 'score_desc'}
                onChange={(event) => updateField('defaultSort', event.target.value)}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="地图样式"
                value={settings?.mapStyle ?? 'normal'}
                onChange={(event) => updateField('mapStyle', event.target.value)}
              >
                {MAP_STYLES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="分析侧重"
                value={settings?.analysisFocus ?? 'balanced'}
                onChange={(event) => updateField('analysisFocus', event.target.value)}
              >
                {ANALYSIS_FOCUS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="每页房源数"
                value={settings?.listingPageSize ?? 5}
                onChange={(event) => updateField('listingPageSize', Number(event.target.value))}
              >
                {pageSizeOptions.map((size) => (
                  <option key={size} value={size}>
                    {size} 条 / 页
                  </option>
                ))}
              </SelectField>
            </div>

            <div className="flex flex-wrap gap-6">
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input
                  type="checkbox"
                  checked={Boolean(settings?.autoOpenResults ?? true)}
                  onChange={(event) => updateField('autoOpenResults', event.target.checked)}
                  className="h-4 w-4 rounded accent-brand-500"
                />
                搜索后自动展开结果面板
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input
                  type="checkbox"
                  checked={Boolean(settings?.saveSearchHistory ?? true)}
                  onChange={(event) => updateField('saveSearchHistory', event.target.checked)}
                  className="h-4 w-4 rounded accent-brand-500"
                />
                保存搜索历史
              </label>
            </div>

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

            <div className="flex justify-end">
              <Button type="submit" loading={saveState.status === 'loading'}>
                保存设置
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      {/* AI 模型：档位 + 平台模型按用途 + 个人 LLM */}
      <Card>
        <CardHeader title="AI 模型" description="选择平台提供的模型，或接入你自己的 LLM（不计平台额度）。" />
        <CardBody className="space-y-5">
          <div>
            <h3 className="text-sm font-medium text-ink-800">模型档位</h3>
            <p className="mt-1 text-xs leading-5 text-ink-400">
              档位映射到不同模型：快速响应更快、深度更全面；平台模型可按用途单独覆盖。
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <SelectField
                label="模型档位"
                value={settings?.modelProfile ?? 'balanced'}
                onChange={(event) => updateField('modelProfile', event.target.value)}
              >
                {(modelOptions.length > 0
                  ? modelOptions
                  : [
                      { value: 'fast', label: '快速' },
                      { value: 'balanced', label: '均衡' },
                      { value: 'deep', label: '深度' },
                    ]
                ).map((option) => (
                  <option key={option.value} value={option.value} disabled={option.enabled === false}>
                    {option.label}
                  </option>
                ))}
              </SelectField>
            </div>
            {llmModelOptions.length > 0 && (
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {[
                  { key: 'chatModel', label: '房源问答模型' },
                  { key: 'searchModel', label: '深度查询模型' },
                  { key: 'insightModel', label: 'AI 评估模型' },
                ].map((item) => (
                  <SelectField
                    key={item.key}
                    label={item.label}
                    value={settings?.[item.key] ?? ''}
                    onChange={(event) => updateField(item.key, event.target.value)}
                  >
                    <option value="">跟随默认</option>
                    {llmModelOptions.map((model) => (
                      <option key={model} value={model}>
                        {model}
                      </option>
                    ))}
                  </SelectField>
                ))}
              </div>
            )}
          </div>

          {/* 个人 LLM */}
          <div className="border-t border-ink-100 pt-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-medium text-ink-800">个人 LLM（可选）</h3>
                <p className="mt-1 text-xs leading-5 text-ink-400">
                  平台提供默认模型（DeepSeek），开箱即用。接入你自己的 OpenAI 兼容接口可用更好的模型，
                  <span className="text-amber-500">仅用于你本人</span>的搜索、评估与问答请求，且不消耗平台额度。
                </p>
              </div>
              {llmQuota && (
                <div className="min-w-[12rem] text-right">
                  <div className="flex items-center justify-end gap-2 text-xs">
                    <span className="text-ink-500">平台 AI 用量</span>
                    <span
                      className={[
                        'font-mono tabular-nums',
                        !llmQuota.unlimited && llmQuota.remaining <= 0 ? 'text-rose-500' : 'text-ink-600',
                      ].join(' ')}
                    >
                      {llmQuota.unlimited
                        ? `已用 ${llmQuota.used} 次 · 不限量`
                        : `已用 ${llmQuota.used} / ${llmQuota.total} 次（剩 ${llmQuota.remaining}）`}
                    </span>
                  </div>
                  {!llmQuota.unlimited && (
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-100">
                      <div
                        className={['h-full rounded-full transition-all', llmQuota.remaining <= 0 ? 'bg-rose-500' : 'bg-brand-500'].join(' ')}
                        style={{ width: `${Math.min(100, Math.round(((llmQuota.used || 0) / Math.max(1, llmQuota.total || 1)) * 100))}%` }}
                      />
                    </div>
                  )}
                  {!llmQuota.unlimited && llmQuota.remaining <= 0 && (
                    <p className="mt-1.5 text-[11px] leading-4 text-rose-500">
                      平台额度已用完：AI 将降级为基础模式。填入个人 LLM Key 可恢复完整能力，或联系管理员调整额度。
                    </p>
                  )}
                </div>
              )}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-4">
              <SelectField
                label="接口协议"
                value={settings?.personalLlmProvider ?? 'openai'}
                onChange={(event) => updateField('personalLlmProvider', event.target.value)}
              >
                <option value="openai">OpenAI 兼容</option>
                <option value="anthropic">Anthropic</option>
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
                label="Base URL"
                value={settings?.personalLlmBaseUrl ?? ''}
                placeholder="https://api.deepseek.com"
                onChange={(event) => updateField('personalLlmBaseUrl', event.target.value)}
              />
              <TextField
                label="模型名"
                value={settings?.personalLlmModel ?? ''}
                placeholder="deepseek-chat"
                onChange={(event) => updateField('personalLlmModel', event.target.value)}
              />
            </div>
            <p className="mt-2 text-[11px] leading-4 text-amber-600/90">
              安全提示：Key 仅保存在你的账户设置中并随你的请求发往模型服务商；请使用限额子 Key，
              使用完毕后记得在服务商侧轮换或删除，并可随时清空此处配置。
            </p>
          </div>
        </CardBody>
      </Card>

      {/* 修改密码 */}
      <Card>
        <CardHeader title="修改密码" description="新密码至少 10 位，需包含字母和数字。" />
        <CardBody>
          <form onSubmit={handleChangePassword} className="space-y-4">
            <TextField
              label="当前密码"
              type="password"
              autoComplete="current-password"
              value={pwd.currentPassword}
              onChange={(event) => setPwd((current) => ({ ...current, currentPassword: event.target.value }))}
              error={pwdErrors.currentPassword}
              className="max-w-md"
            />
            <div className="grid gap-4 sm:grid-cols-2 sm:max-w-lg">
              <TextField
                label="新密码"
                type="password"
                autoComplete="new-password"
                value={pwd.newPassword}
                onChange={(event) => setPwd((current) => ({ ...current, newPassword: event.target.value }))}
                error={pwdErrors.newPassword}
              />
              <TextField
                label="确认新密码"
                type="password"
                autoComplete="new-password"
                value={pwd.confirmPassword}
                onChange={(event) => setPwd((current) => ({ ...current, confirmPassword: event.target.value }))}
                error={pwdErrors.confirmPassword}
              />
            </div>
            {pwdState.message && (
              <p
                className={[
                  'text-sm',
                  pwdState.status === 'success' ? 'text-emerald-600' : 'text-rose-600',
                ].join(' ')}
                role="status"
              >
                {pwdState.message}
              </p>
            )}
            <div className="flex justify-end">
              <Button type="submit" loading={pwdState.status === 'loading'}>
                更新密码
              </Button>
            </div>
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
          {activeTab === 'notifications' && <NotificationsTab />}
          {activeTab === 'settings' && <SettingsTab />}
        </div>
      </div>
    </SiteLayout>
  )
}

export default UserWorkspacePage
