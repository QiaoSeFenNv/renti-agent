import { useEffect, useRef, useState } from 'react'

import Button from '../../components/ui/Button.jsx'
import { EmptyState } from '../../components/ui/Feedback.jsx'
import useAmap from '../../hooks/useAmap.js'
import { MAP_PROVIDER } from '../../hooks/useLeafletMap.js'
import { userService } from '../../services/userService.js'
import { escapeHtml, formatDistance, toNumber } from '../workspace/utils.js'
import { haversineMeters, isCoordPoint } from './detailUtils.js'
import LeafletCommuteMap from './LeafletCommuteMap.jsx'

const DEFAULT_CENTER = [121.4737, 31.2304]
const ANCHOR_PRESETS = ['家', '公司', '其他']

/**
 * 通勤小地图：按 VITE_MAP_PROVIDER 选渲染器——tianditu（默认，Leaflet+天地图瓦片）
 * 或 amap（高德 JS SDK，保留可随时回切）。两版功能对齐。
 * 天地图瓦片加载失败时自动降级到高德。
 */
function CommuteMapCard({ commuteMap }) {
  const [mapFallback, setMapFallback] = useState(false)

  if (MAP_PROVIDER === 'tianditu' && !mapFallback) {
    return (
      <LeafletCommuteMap
        commuteMap={commuteMap}
        onTileError={() => {
          console.warn('[CommuteMapCard] 天地图瓦片加载失败，降级到高德地图')
          setMapFallback(true)
        }}
      />
    )
  }
  return <AmapCommuteMap commuteMap={commuteMap} />
}

/** 高德 JS SDK 版（历史实现，MAP_PROVIDER=amap 时启用） */
function AmapCommuteMap({ commuteMap }) {
  const target = commuteMap?.target
  const property = commuteMap?.property
  const targetOk = isCoordPoint(target)
  const propertyOk = isCoordPoint(property)
  const hasMap = targetOk || propertyOk
  const hasTargetDistance = commuteMap?.hasTargetDistance !== false

  const initialCenter = propertyOk
    ? [toNumber(property.longitude), toNumber(property.latitude)]
    : targetOk
      ? [toNumber(target.longitude), toNumber(target.latitude)]
      : DEFAULT_CENTER
  const { containerRef, mapRef, amap, ready, error } = useAmap({ center: initialCenter, zoom: 14 })
  const overlaysRef = useRef([])
  const anchorMarkerRef = useRef(null)
  const [pendingAnchor, setPendingAnchor] = useState(null)
  const [anchorLabel, setAnchorLabel] = useState('家')
  const [customLabel, setCustomLabel] = useState('')
  const [anchorSaving, setAnchorSaving] = useState(false)
  const [anchorNotice, setAnchorNotice] = useState('')

  // 地图点击 → 待保存锚点
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !amap) return
    const handleClick = (event) => {
      const lnglat = event?.lnglat
      if (!lnglat) return
      setAnchorNotice('')
      setPendingAnchor({ longitude: lnglat.getLng(), latitude: lnglat.getLat() })
    }
    map.on('click', handleClick)
    return () => map.off('click', handleClick)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, amap])

  // 待保存锚点的临时 marker
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !amap) return
    if (anchorMarkerRef.current) {
      anchorMarkerRef.current.setMap(null)
      anchorMarkerRef.current = null
    }
    if (!pendingAnchor) return
    const element = document.createElement('div')
    element.className =
      'whitespace-nowrap rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-medium text-white ring-1 ring-white/30 shadow'
    element.textContent = '📌 待保存锚点'
    anchorMarkerRef.current = new amap.Marker({
      position: [pendingAnchor.longitude, pendingAnchor.latitude],
      content: element,
      anchor: 'bottom-center',
      zIndex: 130,
      map,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, amap, pendingAnchor])

  const saveAnchor = async () => {
    if (!pendingAnchor || anchorSaving) return
    const label = anchorLabel === '其他' ? customLabel.trim() : anchorLabel
    if (!label) {
      setAnchorNotice('请填写地点名称。')
      return
    }
    setAnchorSaving(true)
    setAnchorNotice('')
    try {
      const data = await userService.saveSavedPlace({
        label,
        longitude: pendingAnchor.longitude,
        latitude: pendingAnchor.latitude,
      })
      if (data?.ok === false) throw new Error(data?.summary || '保存失败')
      setAnchorNotice(`已保存“${label}”：${data?.place?.address || '地图选点'}。问答时可直接问“到${label}的通勤”。`)
      setPendingAnchor(null)
      setCustomLabel('')
    } catch (err) {
      setAnchorNotice(err?.message || '保存失败，请稍后重试')
    } finally {
      setAnchorSaving(false)
    }
  }


  const distanceMeters = (() => {
    const declared = toNumber(commuteMap?.distanceMeters)
    if (Number.isFinite(declared) && declared > 0) return declared
    if (targetOk && propertyOk) return haversineMeters(target, property)
    return Number.NaN
  })()

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !amap || !hasMap) return

    overlaysRef.current.forEach((overlay) => overlay.setMap?.(null))
    overlaysRef.current = []
    const overlays = []

    const buildPin = (label, tone) => {
      const element = document.createElement('div')
      element.className = 'flex flex-col items-center'
      element.innerHTML = `
        <span class="whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium text-white shadow-float ring-1 backdrop-blur ${
          tone === 'target' ? 'bg-surface-deep/90 ring-cyan-400/40' : 'bg-brand-600 ring-white/20'
        }">${escapeHtml(label)}</span>
        <span class="mt-1 h-2.5 w-2.5 rounded-full border-2 border-surface-deep shadow ${
          tone === 'target' ? 'bg-cyan-300' : 'bg-brand-400'
        }"></span>`
      return element
    }

    if (targetOk) {
      overlays.push(
        new amap.Marker({
          position: [toNumber(target.longitude), toNumber(target.latitude)],
          content: buildPin(target.label || '目标点', 'target'),
          anchor: 'bottom-center',
          zIndex: 120,
          map,
        }),
      )
    }
    if (propertyOk) {
      overlays.push(
        new amap.Marker({
          position: [toNumber(property.longitude), toNumber(property.latitude)],
          content: buildPin(property.label || '房源', 'property'),
          anchor: 'bottom-center',
          zIndex: 120,
          map,
        }),
      )
    }
    if (targetOk && propertyOk) {
      const line = new amap.Polyline({
        path: [
          [toNumber(target.longitude), toNumber(target.latitude)],
          [toNumber(property.longitude), toNumber(property.latitude)],
        ],
        strokeColor: '#477bff',
        strokeWeight: 3,
        strokeOpacity: 0.85,
        strokeStyle: 'dashed',
        bubble: true,
      })
      map.add(line)
      overlays.push(line)
    }

    const amenities = Array.isArray(commuteMap?.amenities) ? commuteMap.amenities : []
    amenities.filter(isCoordPoint).forEach((amenity) => {
      const element = document.createElement('div')
      element.className =
        'whitespace-nowrap rounded-full bg-surface/90 px-2 py-0.5 text-[10px] font-medium text-ink-700 ring-1 ring-white/20 backdrop-blur'
      element.textContent = `${amenity.label || '配套'}${
        Number.isFinite(toNumber(amenity.distanceMeters)) ? ` · ${formatDistance(amenity.distanceMeters)}` : ''
      }`
      overlays.push(
        new amap.Marker({
          position: [toNumber(amenity.longitude), toNumber(amenity.latitude)],
          content: element,
          anchor: 'center',
          zIndex: 100,
          map,
        }),
      )
    })

    overlaysRef.current = overlays
    try {
      map.setFitView(overlays, false, [48, 48, 48, 48])
    } catch {
      // setFitView 在个别版本对混合覆盖物有兼容问题，忽略即可
    }

    return () => {
      overlaysRef.current.forEach((overlay) => overlay.setMap?.(null))
      overlaysRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, amap, commuteMap])

  return (
    <div>
      {!hasTargetDistance && (
        <p className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800 ring-1 ring-amber-100">
          本次搜索未指定目标点，图示距离仅供参考。
        </p>
      )}
      {hasMap ? (
        <div className="relative h-64 overflow-hidden rounded-xl ring-1 ring-white/[0.08]">
          <div ref={containerRef} className="absolute inset-0" role="application" aria-label="通勤直线距离地图" />
          {error && (
            <div className="absolute inset-0 flex items-center justify-center bg-ink-50">
              <EmptyState icon="🛰️" title="通勤地图加载失败" className="py-0" />
            </div>
          )}
          {Number.isFinite(distanceMeters) && distanceMeters > 0 && (
            <div className="absolute bottom-3 left-3 rounded-full bg-surface/85 px-3 py-1.5 font-mono text-xs font-medium text-ink-800 ring-1 ring-white/10 backdrop-blur">
              直线距离约 {formatDistance(distanceMeters)}
            </div>
          )}
          {pendingAnchor && (
            <div className="absolute right-3 top-3 w-52 rounded-xl bg-surface/95 p-3 text-xs ring-1 ring-white/15 shadow-float backdrop-blur">
              <p className="mb-2 font-medium text-ink-800">把这里设为常用地点</p>
              <div className="mb-2 flex gap-1">
                {ANCHOR_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAnchorLabel(preset)}
                    className={[
                      'flex-1 rounded-full px-2 py-1 ring-1 transition',
                      anchorLabel === preset
                        ? 'bg-brand-600 text-white ring-brand-400/50'
                        : 'bg-white/[0.05] text-ink-500 ring-white/10 hover:text-ink-900',
                    ].join(' ')}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              {anchorLabel === '其他' && (
                <input
                  value={customLabel}
                  onChange={(event) => setCustomLabel(event.target.value)}
                  placeholder="如：健身房、学校"
                  className="mb-2 w-full rounded-lg border-0 bg-black/30 px-2 py-1.5 text-xs text-ink-900 ring-1 ring-inset ring-white/10 placeholder:text-ink-300 focus:ring-brand-500/80"
                />
              )}
              <div className="flex gap-1.5">
                <Button size="sm" className="flex-1" loading={anchorSaving} onClick={saveAnchor}>
                  保存
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setPendingAnchor(null)}>
                  取消
                </Button>
              </div>
            </div>
          )}
          {anchorNotice && !pendingAnchor && (
            <div className="absolute right-3 top-3 max-w-[16rem] rounded-xl bg-surface/95 px-3 py-2 text-xs leading-5 text-ink-700 ring-1 ring-white/15 backdrop-blur">
              {anchorNotice}
              <button type="button" className="ml-1 text-ink-400" onClick={() => setAnchorNotice('')} aria-label="关闭提示">
                ×
              </button>
            </div>
          )}
        </div>
      ) : (
        <EmptyState icon="📍" title="暂无通勤坐标" description="缺少目标点或房源坐标，无法绘制通勤地图。" className="py-8" />
      )}
    </div>
  )
}

export default CommuteMapCard
