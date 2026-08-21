import { useEffect, useRef, useState } from 'react'

import Button from '../../components/ui/Button.jsx'
import { EmptyState } from '../../components/ui/Feedback.jsx'
import useLeafletMap, { fetchTiandituTileKey } from '../../hooks/useLeafletMap.js'
import { userService } from '../../services/userService.js'
import { escapeHtml, formatDistance, toNumber } from '../workspace/utils.js'
import { gcj02ToWgs84, wgs84ToGcj02 } from '../map/coord.js'
import { haversineMeters, isCoordPoint } from './detailUtils.js'

const DEFAULT_CENTER = [121.4737, 31.2304]
const ANCHOR_PRESETS = ['家', '公司', '其他']

/** GCJ02 点 → Leaflet LatLng 数组 [lat, lng] */
const toLatLng = (point) => {
  const [lng, lat] = gcj02ToWgs84(toNumber(point.longitude), toNumber(point.latitude))
  return [lat, lng]
}

/**
 * 通勤小地图（Leaflet + 天地图瓦片版）：与高德版功能对齐——
 * 目标点/房源 pin、直线 Polyline、周边配套小 marker、点击地图保存常用地点锚点。
 * 内部数据 GCJ02，上图前转 WGS84；点击返回的 WGS84 坐标存锚点前转回 GCJ02。
 */
function LeafletCommuteMap({ commuteMap, onTileError }) {
  const target = commuteMap?.target
  const property = commuteMap?.property
  const targetOk = isCoordPoint(target)
  const propertyOk = isCoordPoint(property)
  const hasMap = targetOk || propertyOk
  const hasTargetDistance = commuteMap?.hasTargetDistance !== false

  const [tiandituKey, setTiandituKey] = useState('')

  // 初始化时从后端 Key 池随机取一个天地图瓦片 Key，分摊 QPS 避免 429
  useEffect(() => {
    let cancelled = false
    fetchTiandituTileKey().then((key) => {
      if (!cancelled) setTiandituKey(key)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const initialCenter = propertyOk
    ? [toNumber(property.longitude), toNumber(property.latitude)]
    : targetOk
      ? [toNumber(target.longitude), toNumber(target.latitude)]
      : DEFAULT_CENTER
  const { containerRef, mapRef, L, ready, error } = useLeafletMap({
    center: gcj02ToWgs84(initialCenter[0], initialCenter[1]),
    zoom: 14,
    tiandituKey,
    onTileError: (err) => {
      console.warn('[LeafletCommuteMap] 天地图瓦片加载失败', err)
      // 向父组件传递降级信号
      if (onTileError) {
        onTileError(err)
      }
    },
  })
  const overlaysRef = useRef([])
  const anchorMarkerRef = useRef(null)
  const [pendingAnchor, setPendingAnchor] = useState(null)
  const [anchorLabel, setAnchorLabel] = useState('家')
  const [customLabel, setCustomLabel] = useState('')
  const [anchorSaving, setAnchorSaving] = useState(false)
  const [anchorNotice, setAnchorNotice] = useState('')

  const distanceMeters = (() => {
    const declared = toNumber(commuteMap?.distanceMeters)
    if (Number.isFinite(declared) && declared > 0) return declared
    if (targetOk && propertyOk) return haversineMeters(target, property)
    return Number.NaN
  })()

  /* 覆盖物渲染 */
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !hasMap) return undefined

    overlaysRef.current.forEach((overlay) => overlay.remove())
    const overlays = []

    const pinIcon = (label, tone) =>
      L.divIcon({
        className: '',
        iconAnchor: [0, 0],
        html: `<div class="flex -translate-x-1/2 -translate-y-full flex-col items-center">
          <span class="whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium text-white shadow-float ring-1 backdrop-blur ${
            tone === 'target' ? 'bg-surface-deep/90 ring-cyan-400/40' : 'bg-brand-600 ring-white/20'
          }">${escapeHtml(label)}</span>
          <span class="mt-1 h-2.5 w-2.5 rounded-full border-2 border-surface-deep shadow ${
            tone === 'target' ? 'bg-cyan-300' : 'bg-brand-400'
          }"></span></div>`,
      })

    if (targetOk) {
      overlays.push(L.marker(toLatLng(target), { icon: pinIcon(target.label || '目标点', 'target'), zIndexOffset: 120 }).addTo(map))
    }
    if (propertyOk) {
      overlays.push(L.marker(toLatLng(property), { icon: pinIcon(property.label || '房源', 'property'), zIndexOffset: 120 }).addTo(map))
    }
    if (targetOk && propertyOk) {
      overlays.push(
        L.polyline([toLatLng(target), toLatLng(property)], {
          color: '#477bff',
          weight: 3,
          opacity: 0.85,
          dashArray: '6 6',
        }).addTo(map),
      )
    }

    const amenities = Array.isArray(commuteMap?.amenities) ? commuteMap.amenities : []
    amenities.filter(isCoordPoint).forEach((amenity) => {
      const text = `${escapeHtml(amenity.label || '配套')}${
        Number.isFinite(toNumber(amenity.distanceMeters)) ? ` · ${formatDistance(amenity.distanceMeters)}` : ''
      }`
      overlays.push(
        L.marker(toLatLng(amenity), {
          icon: L.divIcon({
            className: '',
            iconAnchor: [0, 0],
            html: `<span class="-translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-surface/90 px-2 py-0.5 text-[10px] font-medium text-ink-700 ring-1 ring-white/20 backdrop-blur inline-block">${text}</span>`,
          }),
          zIndexOffset: 100,
        }).addTo(map),
      )
    })

    overlaysRef.current = overlays
    const points = overlays.filter((o) => o.getLatLng).map((o) => o.getLatLng())
    if (points.length > 0) {
      try {
        map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: 16 })
      } catch {
        /* 单点等边界退化场景忽略 */
      }
    }

    return () => {
      overlaysRef.current.forEach((overlay) => overlay.remove())
      overlaysRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, commuteMap])

  /* 地图点击 → 待保存锚点（Leaflet 给 WGS84，存回 GCJ02） */
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return undefined
    const handleClick = (event) => {
      const [gcjLng, gcjLat] = wgs84ToGcj02(event.latlng.lng, event.latlng.lat)
      setAnchorNotice('')
      setPendingAnchor({ longitude: gcjLng, latitude: gcjLat, wgs: [event.latlng.lat, event.latlng.lng] })
    }
    map.on('click', handleClick)
    return () => map.off('click', handleClick)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  /* 待保存锚点的临时 marker */
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return undefined
    if (anchorMarkerRef.current) {
      anchorMarkerRef.current.remove()
      anchorMarkerRef.current = null
    }
    if (!pendingAnchor) return undefined
    anchorMarkerRef.current = L.marker(pendingAnchor.wgs, {
      icon: L.divIcon({
        className: '',
        iconAnchor: [0, 0],
        html: '<span class="-translate-x-1/2 -translate-y-full inline-block whitespace-nowrap rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-medium text-white ring-1 ring-white/30 shadow">📌 待保存锚点</span>',
      }),
      zIndexOffset: 130,
    }).addTo(map)
    return undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pendingAnchor])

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

  return (
    <div>
      {!hasTargetDistance && (
        <p className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800 ring-1 ring-amber-100">
          本次搜索未指定目标点，图示距离仅供参考。
        </p>
      )}
      {hasMap ? (
        <div className="relative h-64 overflow-hidden rounded-xl ring-1 ring-white/[0.08]">
          <div ref={containerRef} className="absolute inset-0 z-0" role="application" aria-label="通勤直线距离地图" />
          {error && (
            <div className="absolute inset-0 flex items-center justify-center bg-ink-50">
              <EmptyState icon="🛰️" title="通勤地图加载失败" className="py-0" />
            </div>
          )}
          {Number.isFinite(distanceMeters) && distanceMeters > 0 && (
            <div className="absolute bottom-3 left-3 z-[500] rounded-full bg-surface/85 px-3 py-1.5 font-mono text-xs font-medium text-ink-800 ring-1 ring-white/10 backdrop-blur">
              直线距离约 {formatDistance(distanceMeters)}
            </div>
          )}
          {pendingAnchor && (
            <div className="absolute right-3 top-3 z-[500] w-52 rounded-xl bg-surface/95 p-3 text-xs ring-1 ring-white/15 shadow-float backdrop-blur">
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
            <div className="absolute right-3 top-3 z-[500] max-w-[16rem] rounded-xl bg-surface/95 px-3 py-2 text-xs leading-5 text-ink-700 ring-1 ring-white/15 backdrop-blur">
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

export default LeafletCommuteMap
