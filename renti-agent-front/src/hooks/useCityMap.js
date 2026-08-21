import { useEffect, useRef, useState } from 'react'

import { createLeafletEngine } from '../features/map/engine/createLeafletEngine.js'
import { createAmapEngine } from '../features/map/engine/createAmapEngine.js'
import { fetchTiandituTileKey } from './useLeafletMap.js'

/** 当前地图供应商（tianditu | amap） */
export const MAP_PROVIDER = (import.meta.env.VITE_MAP_PROVIDER || 'tianditu').toLowerCase()

/**
 * 城市工作台大地图统一入口：按 VITE_MAP_PROVIDER 创建对应引擎，
 * 天地图瓦片加载失败时自动降级到高德。
 * 页面代码只依赖引擎接口（GCJ02 坐标），与具体地图 SDK 解耦。
 *
 * @returns {{ containerRef, engineRef, ready, error, provider }}
 */
export function useCityMap({ center = [121.4737, 31.2304], zoom = 12 } = {}) {
  const containerRef = useRef(null)
  const engineRef = useRef(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(null)
  const [activeProvider, setActiveProvider] = useState(MAP_PROVIDER)
  const fallbackTriggeredRef = useRef(false)

  useEffect(() => {
    let disposed = false
    const container = containerRef.current
    if (!container) return undefined

    const boot = async () => {
      try {
        let engine
        if (activeProvider === 'amap') {
          engine = await createAmapEngine({ container, center, zoom })
        } else {
          // 从后端 Key 池随机取一个天地图瓦片 Key，分摊 QPS 避免 429
          const tiandituKey = await fetchTiandituTileKey()
          // 天地图：传入 onTileError 回调，瓦片连续失败时触发降级
          engine = createLeafletEngine({
            container,
            center,
            zoom,
            tiandituKey,
            onTileError: (err) => {
              if (fallbackTriggeredRef.current || disposed) return
              fallbackTriggeredRef.current = true
              console.warn('[useCityMap] 天地图瓦片加载失败，降级到高德地图', err)
              // 销毁当前引擎并重建高德引擎
              engineRef.current?.destroy()
              engineRef.current = null
              setReady(false)
              setActiveProvider('amap')
            },
          })
        }
        if (disposed) {
          engine.destroy()
          return
        }
        engineRef.current = engine
        setReady(true)
      } catch (err) {
        console.error('[useCityMap] 地图初始化失败', err)
        if (!disposed) setError(err)
      }
    }
    boot()

    return () => {
      disposed = true
      engineRef.current?.destroy()
      engineRef.current = null
    }
    // activeProvider 变化时重新初始化（降级场景）
  }, [activeProvider, center, zoom])

  return { containerRef, engineRef, ready, error, provider: activeProvider }
}

export default useCityMap
