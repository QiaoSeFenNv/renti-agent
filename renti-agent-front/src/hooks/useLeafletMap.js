import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const TIANDITU_KEY = import.meta.env.VITE_TIANDITU_WEB_KEY
const SUBDOMAINS = ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7']

/** 当前地图供应商（tianditu | amap），前端各地图组件据此选渲染器 */
export const MAP_PROVIDER = (import.meta.env.VITE_MAP_PROVIDER || 'tianditu').toLowerCase()

/**
 * Leaflet + 天地图 WMTS 瓦片（vec_w 矢量底图 + cva_w 中文注记，Web 墨卡托）。
 *
 * 注意坐标系：天地图瓦片是 CGCS2000（≈WGS84），系统内部数据是 GCJ02——
 * 所有 GCJ02 坐标上图前必须经 features/map/coord.js 转换。
 *
 * @param {object} options
 * @param {[number, number]} [options.center] 初始中心 [lng, lat]（WGS84）
 * @param {number} [options.zoom]
 * @param {(err: Error) => void} [options.onTileError] 瓦片加载失败回调（连续3次触发降级）
 * @returns {{ containerRef, mapRef, L, ready, error }}
 */
export function useLeafletMap({ center = [121.4692, 31.2323], zoom = 13, onTileError } = {}) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(null)
  const tileErrorCountRef = useRef(0)

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return undefined
    if (!TIANDITU_KEY) {
      setError(new Error('未配置 VITE_TIANDITU_WEB_KEY'))
      return undefined
    }
    try {
      const map = L.map(containerRef.current, {
        center: [center[1], center[0]],
        zoom,
        zoomControl: false,
        attributionControl: false,
        minZoom: 3,
        maxZoom: 18,
      })

      const handleTileError = () => {
        tileErrorCountRef.current += 1
        if (tileErrorCountRef.current >= 3 && onTileError) {
          const err = new Error('天地图瓦片连续加载失败，建议降级到高德地图')
          console.warn('[useLeafletMap] 瓦片加载失败次数达到阈值，触发降级回调', err)
          onTileError(err)
        }
      }

      const vecLayer = L.tileLayer(`https://{s}.tianditu.gov.cn/vec_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=vec&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${TIANDITU_KEY}`, {
        subdomains: SUBDOMAINS,
        maxZoom: 18,
      })
      vecLayer.on('tileerror', handleTileError)
      vecLayer.addTo(map)

      const cvaLayer = L.tileLayer(`https://{s}.tianditu.gov.cn/cva_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=cva&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${TIANDITU_KEY}`, {
        subdomains: SUBDOMAINS,
        maxZoom: 18,
      })
      cvaLayer.on('tileerror', handleTileError)
      cvaLayer.addTo(map)

      L.control.attribution({ prefix: false }).addAttribution('© 天地图 GS(2024)0568号').addTo(map)
      mapRef.current = map
      setReady(true)
    } catch (err) {
      console.error('[useLeafletMap] 地图初始化失败', err)
      setError(err)
    }
    return () => {
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
    }
    // 地图实例仅创建一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { containerRef, mapRef, L, ready, error }
}

export default useLeafletMap
