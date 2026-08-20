import { loadAmap } from '../../../hooks/useAmap.js'
import { THEME_CHANGE_EVENT, THEME_STORAGE_KEY } from '../../../hooks/useTheme.js'

const MAP_STYLES = { dark: 'amap://styles/dark', light: 'amap://styles/whitesmoke', normal: 'amap://styles/normal' }
const themeMapStyle = () =>
  (typeof document !== 'undefined' ? document.documentElement.dataset.theme : 'dark') === 'light'
    ? MAP_STYLES.normal
    : MAP_STYLES.dark

const htmlToElement = (html) => {
  const wrap = document.createElement('div')
  wrap.innerHTML = html
  return wrap.firstElementChild || wrap
}

/**
 * 高德 JS SDK 引擎（回退路径，MAP_PROVIDER=amap 时启用）。坐标本就是 GCJ02，无需转换。
 * 与 createLeafletEngine 同接口。
 */
export async function createAmapEngine({ container, center, zoom }) {
  const AMap = await loadAmap()
  const map = new AMap.Map(container, {
    center,
    zoom,
    mapStyle: themeMapStyle(),
    viewMode: '2D',
  })
  map.addControl(new AMap.Scale())

  const syncMapStyle = () => map.setMapStyle(themeMapStyle())
  window.addEventListener(THEME_CHANGE_EVENT, syncMapStyle)
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_STORAGE_KEY) syncMapStyle()
  })

  let infoWindow = null

  return {
    provider: 'amap',

    setView(lnglat, nextZoom) {
      map.setZoomAndCenter(nextZoom ?? map.getZoom(), lnglat)
    },

    onClick(callback) {
      const handler = (event) => callback([event.lnglat.getLng(), event.lnglat.getLat()])
      map.on('click', handler)
      return () => map.off('click', handler)
    },

    addMarker({ lnglat, html, anchor = 'bottom', zIndex = 100, onClick }) {
      const marker = new AMap.Marker({
        position: lnglat,
        content: htmlToElement(html),
        anchor: anchor === 'center' ? 'center' : 'bottom-center',
        zIndex,
        map,
      })
      if (onClick) marker.on('click', onClick)
      return { remove: () => marker.setMap(null) }
    },

    addCircle({ lnglat, radius }) {
      const circle = new AMap.Circle({
        center: lnglat,
        radius,
        strokeColor: '#1678c2',
        strokeOpacity: 0.52,
        strokeWeight: 1.4,
        fillColor: '#2bb7c8',
        fillOpacity: 0.08,
        bubble: true,
      })
      map.add(circle)
      return { remove: () => circle.setMap(null) }
    },

    addPolyline({ path, color = '#477bff', weight = 3, opacity = 0.8, dashed = false, style }) {
      // solid 实线 / dashed 长虚线（乘车段）/ dotted 圆点线（步行段）
      const resolved = style || (dashed ? 'dashed' : 'solid')
      const line = new AMap.Polyline({
        path,
        strokeColor: color,
        strokeWeight: weight,
        strokeOpacity: opacity,
        strokeStyle: resolved === 'solid' ? 'solid' : 'dashed',
        strokeDasharray: resolved === 'dotted' ? [2, 8] : [10, 8],
        lineCap: resolved === 'dotted' ? 'round' : 'butt',
        zIndex: 220,
        bubble: true,
        showDir: resolved !== 'dotted',
      })
      map.add(line)
      return { remove: () => line.setMap(null) }
    },

    openPopup({ lnglat, element, offsetY = 0 }) {
      if (!infoWindow) {
        infoWindow = new AMap.InfoWindow({ offset: new AMap.Pixel(0, offsetY) })
      }
      infoWindow.setContent(element)
      infoWindow.open(map, lnglat)
    },

    closePopup() {
      infoWindow?.close?.()
    },

    destroy() {
      infoWindow?.close?.()
      map.destroy()
    },
  }
}
