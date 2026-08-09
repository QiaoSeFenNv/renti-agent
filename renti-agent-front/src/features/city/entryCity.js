import { loadAmap } from '../../hooks/useAmap.js'
import { cityService } from '../../services/cityService.js'

const LAST_CITY_KEY = 'renti.lastCity'
const DEFAULT_CITY = '上海'

const normalizeCityName = (name) => String(name || '').replace(/市$/, '').trim()

const isEnabled = (city) => city?.enabled ?? city?.status === 'available'

/**
 * 高德 IP 定位城市（AMap.CitySearch）：无需用户授权弹窗，毫秒级返回。
 * 仅在前端地图供应商为高德时启用（天地图无等价服务，避免只为定位加载高德 JS）；
 * 超时或失败返回 null，不阻塞进入流程。
 */
export function locateCityByIp(timeoutMs = 2000) {
  if ((import.meta.env.VITE_MAP_PROVIDER || 'tianditu').toLowerCase() !== 'amap') {
    return Promise.resolve(null)
  }
  const locate = loadAmap().then(
    (AMap) =>
      new Promise((resolve) => {
        AMap.plugin('AMap.CitySearch', () => {
          try {
            new AMap.CitySearch().getLocalCity((status, result) => {
              resolve(status === 'complete' && result?.info === 'OK' ? result.city || null : null)
            })
          } catch {
            resolve(null)
          }
        })
      }),
  )
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))
  return Promise.race([locate, timeout]).catch(() => null)
}

/**
 * 「开始找房」一键直达的城市决策：
 * 1. 上次进入的城市（localStorage）仍开通 → 直达；
 * 2. IP 定位城市已开通 → 直达；
 * 3. 否则默认上海（或第一个开通城市），工作台内提示可切换。
 *
 * @param {Array} [preloadedCities] 已加载的城市列表（可省，内部会请求）
 * @returns {Promise<{city: string, reason: 'last'|'located'|'default'}>}
 */
export async function resolveEntryCity(preloadedCities) {
  let cities = Array.isArray(preloadedCities) ? preloadedCities : []
  if (cities.length === 0) {
    try {
      const data = await cityService.getCities({ limit: 50 })
      cities = Array.isArray(data?.cities) ? data.cities : Array.isArray(data?.items) ? data.items : []
    } catch {
      cities = []
    }
  }
  const enabledNames = cities.filter(isEnabled).map((city) => city.name)

  const last = localStorage.getItem(LAST_CITY_KEY)
  if (last && enabledNames.includes(last)) {
    return { city: last, reason: 'last' }
  }

  const located = await locateCityByIp()
  if (located) {
    const hit = enabledNames.find((name) => normalizeCityName(name) === normalizeCityName(located))
    if (hit) return { city: hit, reason: 'located' }
  }

  return {
    city: enabledNames.includes(DEFAULT_CITY) ? DEFAULT_CITY : enabledNames[0] || DEFAULT_CITY,
    reason: 'default',
  }
}

export function rememberCity(name) {
  if (name) localStorage.setItem(LAST_CITY_KEY, name)
}

/** 工作台城市切换器用：已开通城市名列表 */
export async function listEnabledCities() {
  const cities = await loadCities()
  return cities.filter(isEnabled).map((city) => city.name)
}

/** 工作台城市切换器用：已开通城市对象（含 status，用于区分已接入 / 数据准备中） */
export async function listEnabledCityOptions() {
  const cities = await loadCities()
  return cities.filter(isEnabled)
}

let cityListCache = null

async function loadCities() {
  if (cityListCache) return cityListCache
  try {
    const data = await cityService.getCities({ limit: 50 })
    cityListCache = Array.isArray(data?.cities) ? data.cities : Array.isArray(data?.items) ? data.items : []
  } catch {
    cityListCache = null
    return []
  }
  return cityListCache
}

/** 城市默认中心坐标（GCJ02 [lng, lat]），大地图切城定位用；未知城市返回 null */
export async function getCityCenter(name) {
  const cities = await loadCities()
  const hit = cities.find((city) => city.name === name)
  const lng = Number(hit?.defaultLongitude)
  const lat = Number(hit?.defaultLatitude)
  return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null
}
