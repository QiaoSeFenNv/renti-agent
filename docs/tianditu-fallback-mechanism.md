# 天地图瓦片加载失败降级机制

**实现日期**：2026-08-05  
**状态**：已完成并验证构建

## 概述

实现了从天地图瓦片到高德地图的自动降级机制，确保在天地图服务不可用时前端地图功能不中断。降级在两个场景生效：

1. **工作台大地图**（`CityWorkspacePage`）：通过 `useCityMap` hook 管理
2. **详情页小地图**（`CommuteMapCard`）：通过组件状态管理

## 降级触发条件

瓦片连续加载失败 **≥3 次** 时触发降级，避免偶发网络抖动误触发。

## 实现架构

### 1. Leaflet 引擎层（`createLeafletEngine.js`）

**位置**：`src/features/map/engine/createLeafletEngine.js`

```javascript
export function createLeafletEngine({ 
  container, center, zoom, tiandituKey, 
  onTileError  // 新增：瓦片错误回调
}) {
  let tileErrorCount = 0
  const handleTileError = () => {
    tileErrorCount += 1
    if (tileErrorCount >= 3 && onTileError) {
      onTileError(new Error('天地图瓦片连续加载失败'))
    }
  }

  const vecLayer = L.tileLayer(wmts('vec'), layerOptions)
  vecLayer.on('tileerror', handleTileError)
  
  const cvaLayer = L.tileLayer(wmts('cva'), layerOptions)
  cvaLayer.on('tileerror', handleTileError)
}
```

### 2. useLeafletMap Hook

**位置**：`src/hooks/useLeafletMap.js`

新增 `onTileError` 参数并透传给底层瓦片图层：

```javascript
export function useLeafletMap({ 
  center, zoom, 
  onTileError  // 新增参数
} = {}) {
  const tileErrorCountRef = useRef(0)
  
  const handleTileError = () => {
    tileErrorCountRef.current += 1
    if (tileErrorCountRef.current >= 3 && onTileError) {
      onTileError(new Error('天地图瓦片连续加载失败'))
    }
  }
  
  vecLayer.on('tileerror', handleTileError)
  cvaLayer.on('tileerror', handleTileError)
}
```

### 3. 工作台大地图降级（`useCityMap`）

**位置**：`src/hooks/useCityMap.js`

核心改动：
- 新增 `activeProvider` 状态（初始为 `VITE_MAP_PROVIDER`）
- 新增 `fallbackTriggeredRef` 防止重复触发
- 瓦片加载失败时销毁当前引擎，切换 `activeProvider` 为 `'amap'`
- `useEffect` 依赖 `activeProvider`，状态变化时自动重建引擎

```javascript
export function useCityMap({ center, zoom } = {}) {
  const [activeProvider, setActiveProvider] = useState(MAP_PROVIDER)
  const fallbackTriggeredRef = useRef(false)

  useEffect(() => {
    const boot = async () => {
      if (activeProvider === 'amap') {
        engine = await createAmapEngine({ container, center, zoom })
      } else {
        engine = createLeafletEngine({
          container, center, zoom,
          tiandituKey: import.meta.env.VITE_TIANDITU_WEB_KEY,
          onTileError: (err) => {
            if (fallbackTriggeredRef.current) return
            fallbackTriggeredRef.current = true
            console.warn('[useCityMap] 天地图瓦片加载失败，降级到高德地图', err)
            engineRef.current?.destroy()
            setReady(false)
            setActiveProvider('amap')  // 触发重建
          },
        })
      }
    }
  }, [activeProvider, center, zoom])  // activeProvider 变化时重新初始化
}
```

### 4. 详情页小地图降级（`CommuteMapCard`）

**位置**：`src/features/property/CommuteMapCard.jsx`

组件级降级：
- 新增 `mapFallback` 状态
- 天地图模式下传入 `onTileError` 回调
- 降级时设置 `mapFallback=true`，切换渲染 `AmapCommuteMap`

```javascript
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
```

**`LeafletCommuteMap` 子组件**：接收 `onTileError` prop 并透传给 `useLeafletMap`

```javascript
function LeafletCommuteMap({ commuteMap, onTileError }) {
  const { containerRef, mapRef, L, ready, error } = useLeafletMap({
    center: gcj02ToWgs84(initialCenter[0], initialCenter[1]),
    zoom: 14,
    onTileError: (err) => {
      console.warn('[LeafletCommuteMap] 天地图瓦片加载失败', err)
      if (onTileError) onTileError(err)  // 向上传递
    },
  })
}
```

## 降级流程

### 工作台大地图
1. 瓦片加载失败 3 次 → `createLeafletEngine` 的 `handleTileError` 调用 `onTileError`
2. `useCityMap` 的回调触发 → 销毁当前 Leaflet 引擎 → 设置 `activeProvider='amap'`
3. `useEffect` 检测到 `activeProvider` 变化 → 重新运行 `boot()` → 创建高德引擎
4. 页面无感切换，现有 marker/circle 等由上层页面重建

### 详情页小地图
1. 瓦片加载失败 3 次 → `useLeafletMap` 的 `handleTileError` 调用 `onTileError`
2. `LeafletCommuteMap` 向上传递 → `CommuteMapCard` 设置 `mapFallback=true`
3. 组件重新渲染，条件分支切换到 `<AmapCommuteMap />`

## 验证清单

- [x] `createLeafletEngine.js` 接收并使用 `onTileError` 参数
- [x] `useLeafletMap.js` 接收并透传 `onTileError`
- [x] `useCityMap.js` 实现状态驱动的引擎重建
- [x] `CommuteMapCard.jsx` 组件级降级状态
- [x] `LeafletCommuteMap.jsx` 向上传递瓦片错误
- [x] 前端构建通过（`npm run build` 成功）

## 测试建议

1. **模拟瓦片失败**：浏览器 DevTools Network 面板阻止 `tianditu.gov.cn` 域名请求
2. **观察日志**：Console 应显示 3 次瓦片错误后的降级警告
3. **验证地图切换**：地图应从 Leaflet 天地图自动切换到高德 JS SDK
4. **检查功能完整性**：marker、circle、popup 等功能在降级后正常工作

## 配置

降级机制无需额外配置，依赖现有环境变量：
- `VITE_MAP_PROVIDER`：初始地图供应商（`tianditu` 或 `amap`）
- `VITE_TIANDITU_WEB_KEY`：天地图 Web Key
- `VITE_AMAP_KEY`：高德地图 Key（降级目标）

## 已知约束

1. **降级单向性**：降级后不会自动恢复到天地图（需刷新页面重置）
2. **状态不迁移**：工作台大地图降级时现有 marker 等需由页面重建（已在 `CityWorkspacePage` 的 `mapReady` 依赖中处理）
3. **并发安全**：使用 `fallbackTriggeredRef` 防止重复触发，确保降级仅执行一次

## 相关文件

- `src/features/map/engine/createLeafletEngine.js`
- `src/hooks/useLeafletMap.js`
- `src/hooks/useCityMap.js`
- `src/features/property/CommuteMapCard.jsx`
- `src/features/property/LeafletCommuteMap.jsx`
