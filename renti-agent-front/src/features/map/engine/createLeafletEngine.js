import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

import { gcj02ToWgs84, wgs84ToGcj02 } from '../coord.js'

const SUBDOMAINS = ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7']
/** 折线样式 → SVG dashArray：solid 实线 / dashed 长虚线（乘车段）/ dotted 圆点线（步行段） */
const DASH_ARRAY = {
  solid: null,
  dashed: '8 6',
  dotted: '1 7',
}
const ANCHOR_CLASS = {
  bottom: '-translate-x-1/2 -translate-y-full',
  center: '-translate-x-1/2 -translate-y-1/2',
}

const toLatLng = ([lng, lat]) => {
  const [wlng, wlat] = gcj02ToWgs84(lng, lat)
  return [wlat, wlng]
}

/**
 * Leaflet + 天地图瓦片引擎。对外统一 GCJ02 坐标（[lng, lat]），内部转 WGS84。
 * 与 createAmapEngine 同接口：setView/onClick/addMarker/addCircle/openPopup/closePopup/destroy。
 *
 * @param {object} options
 * @param {HTMLElement} options.container 地图容器
 * @param {[number, number]} options.center 初始中心 GCJ02 [lng, lat]
 * @param {number} options.zoom 初始缩放级别
 * @param {string} options.tiandituKey 天地图 Web Key
 * @param {(err: Error) => void} [options.onTileError] 瓦片连续加载失败回调（用于触发降级）
 */
export function createLeafletEngine({ container, center, zoom, tiandituKey, onTileError }) {
  if (!tiandituKey) {
    throw new Error('天地图 Web Key 未配置（VITE_TIANDITU_WEB_KEY）')
  }

  const map = L.map(container, {
    center: toLatLng(center),
    zoom,
    zoomControl: false,
    attributionControl: false,
    minZoom: 3,
    maxZoom: 18,
  })

  let tileErrorCount = 0
  const handleTileError = () => {
    tileErrorCount += 1
    if (tileErrorCount >= 3 && onTileError) {
      const err = new Error('天地图瓦片连续加载失败，触发降级')
      console.warn('[createLeafletEngine] 瓦片加载失败次数达到阈值', err)
      onTileError(err)
    }
  }

  const layerOptions = { subdomains: SUBDOMAINS, maxZoom: 18 }
  const wmts = (layer) =>
    `https://{s}.tianditu.gov.cn/${layer}_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${tiandituKey}`

  const vecLayer = L.tileLayer(wmts('vec'), layerOptions)
  vecLayer.on('tileerror', handleTileError)
  vecLayer.addTo(map)

  const cvaLayer = L.tileLayer(wmts('cva'), layerOptions)
  cvaLayer.on('tileerror', handleTileError)
  cvaLayer.addTo(map)

  L.control.attribution({ prefix: false }).addAttribution('© 天地图 GS(2024)0568号').addTo(map)

  let popup = null
  const clickHandlers = []

  return {
    provider: 'tianditu',

    setView(lnglat, nextZoom) {
      map.setView(toLatLng(lnglat), nextZoom ?? map.getZoom())
    },

    onClick(callback) {
      const handler = (event) => {
        const [lng, lat] = wgs84ToGcj02(event.latlng.lng, event.latlng.lat)
        callback([lng, lat])
      }
      map.on('click', handler)
      clickHandlers.push({ callback, handler })
      return () => {
        map.off('click', handler)
        const idx = clickHandlers.findIndex((h) => h.callback === callback)
        if (idx >= 0) clickHandlers.splice(idx, 1)
      }
    },

    offClick(callback) {
      const idx = clickHandlers.findIndex((h) => h.callback === callback)
      if (idx >= 0) {
        map.off('click', clickHandlers[idx].handler)
        clickHandlers.splice(idx, 1)
      }
    },

    addMarker({ lnglat, html, anchor = 'bottom', zIndex = 100, onClick }) {
      const marker = L.marker(toLatLng(lnglat), {
        icon: L.divIcon({
          className: '',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          html: `<div class="${ANCHOR_CLASS[anchor] || ANCHOR_CLASS.bottom}" style="width:max-content">${html}</div>`,
        }),
        zIndexOffset: zIndex,
        interactive: Boolean(onClick),
      }).addTo(map)
      if (onClick) {
        marker.on('click', (event) => {
          L.DomEvent.stopPropagation(event)
          onClick()
        })
      }
      return { remove: () => marker.remove() }
    },

    addCircle({ lnglat, radius }) {
      const circle = L.circle(toLatLng(lnglat), {
        radius,
        color: '#1678c2',
        opacity: 0.52,
        weight: 1.4,
        fillColor: '#2bb7c8',
        fillOpacity: 0.08,
      }).addTo(map)
      return { remove: () => circle.remove() }
    },

    addPolyline({ path, color = '#477bff', weight = 2, opacity = 0.7, dashed = false, style }) {
      const latlngs = path.map(([lng, lat]) => toLatLng([lng, lat]))
      const resolved = style || (dashed ? 'dashed' : 'solid')
      const line = L.polyline(latlngs, {
        color,
        weight,
        opacity,
        dashArray: DASH_ARRAY[resolved] ?? null,
        // 点线用圆头，否则短划会被渲染成方块，看不出与虚线的区别
        lineCap: resolved === 'dotted' ? 'round' : 'butt',
      })
      line.addTo(map)
      return { remove: () => line.remove(), bringToFront: () => line.bringToFront() }
    },

    openPopup({ lnglat, element, offsetY = 0 }) {
      if (!popup) {
        popup = L.popup({
          className: 'renti-popup',
          closeButton: true,
          maxWidth: 300,
          offset: [0, offsetY],
          autoPan: true,
        })
      }
      popup.setLatLng(toLatLng(lnglat)).setContent(element).openOn(map)
    },

    closePopup() {
      popup?.remove()
    },

    destroy() {
      popup?.remove()
      map.remove()
    },
  }
}
