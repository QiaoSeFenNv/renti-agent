import apiClient from './apiClient.js'

/** 管理后台 API（全部走 renti_admin_session Cookie） */
export const adminService = {
  // 总览与用户
  getOverview: () => apiClient.get('/api/admin/overview'),
  // 检索链路（阶段地图 + 实时健康）
  getPipelineStatus: () => apiClient.get('/api/admin/pipeline/status'),
  updatePipelineStatus: (stages) => apiClient.post('/api/admin/pipeline/status', { stages }),
  getUsers: (params = {}) => apiClient.get('/api/admin/users', { params }),
  getUserDetail: (userId) => apiClient.get(`/api/admin/users/${userId}`),
  updateUserSettings: (userId, payload) =>
    apiClient.put(`/api/admin/users/${userId}/settings`, payload),
  updateUserConfig: (userId, payload) => apiClient.put(`/api/admin/users/${userId}/config`, payload),
  resetUserConfig: (userId) => apiClient.delete(`/api/admin/users/${userId}/config`),
  updateUserLlmQuota: (userId, payload) => apiClient.put(`/api/admin/users/${userId}/llm-quota`, payload),
  resetUserPassword: (userId, payload) =>
    apiClient.post(`/api/admin/users/${userId}/password`, payload),
  deleteUser: (userId) => apiClient.delete(`/api/admin/users/${userId}`),

  // 账号与安全
  changeAdminPassword: (payload) => apiClient.post('/api/admin/change-password', payload),

  // 地图提供商（服务端 Key + 天地图瓦片 Key 池）
  getMapProviders: () => apiClient.get('/api/admin/map-providers'),
  updateMapProviders: (payload) => apiClient.put('/api/admin/map-providers', payload),
  getTileKeys: () => apiClient.get('/api/admin/map-providers/tile-keys'),
  updateTileKeys: (payload) => apiClient.put('/api/admin/map-providers/tile-keys', payload),

  // 观测：日志 / trace / 交互 / 审计
  getLogs: (params) => apiClient.get('/api/admin/logs', { params }),
  clearLogs: (kind) => apiClient.delete('/api/admin/logs', { params: kind ? { kind } : {} }),
  getAgentTraces: (params) => apiClient.get('/api/admin/agent-traces', { params }),
  getAgentTraceDetail: (traceId) => apiClient.get(`/api/admin/agent-traces/${traceId}`),
  clearAgentTraces: () => apiClient.delete('/api/admin/agent-traces'),
  getUserInteractions: (params) => apiClient.get('/api/admin/user-interactions', { params }),
  getUserInteractionDetail: (id) => apiClient.get(`/api/admin/user-interactions/${id}`),
  getRetrievalAudits: (params) => apiClient.get('/api/admin/retrieval-audits', { params }),
  getRetrievalAuditDetail: (id) => apiClient.get(`/api/admin/retrieval-audits/${id}`),
  replayRetrievalAudit: (id) => apiClient.post(`/api/admin/retrieval-audits/${id}/replay`),
  clearRetrievalAudits: () => apiClient.delete('/api/admin/retrieval-audits'),

  // 公告
  getNotifications: () => apiClient.get('/api/admin/notifications'),
  createNotification: (payload) => apiClient.post('/api/admin/notifications', payload),
  updateNotification: (id, payload) => apiClient.put(`/api/admin/notifications/${id}`, payload),
  deleteNotification: (id) => apiClient.delete(`/api/admin/notifications/${id}`),

  // 用户反馈
  getFeedbacks: () => apiClient.get('/api/admin/feedbacks'),
  getFeedbackUnreadCount: () => apiClient.get('/api/admin/feedbacks/unread-count'),
  markFeedbackRead: (id) => apiClient.post(`/api/admin/feedbacks/${id}/read`),
  markAllFeedbackRead: () => apiClient.post('/api/admin/feedbacks/read-all'),
  deleteFeedback: (id) => apiClient.delete(`/api/admin/feedbacks/${id}`),

  // 用户导入房源管理
  getImportedListings: (params) => apiClient.get('/api/admin/imported-listings', { params }),
  reindexImportedListing: (id) => apiClient.post(`/api/admin/imported-listings/${id}/reindex`, {}),

  // 系统集成配置
  getIntegrationsConfig: () => apiClient.get('/api/admin/system-integrations/config'),
  updateIntegrationsConfig: (payload) =>
    apiClient.put('/api/admin/system-integrations/config', payload),
  testLlmPool: () => apiClient.post('/api/admin/system-integrations/llm-test', {}),
  testRedis: () => apiClient.post('/api/admin/system-integrations/redis-test', {}),
  testSearch: () => apiClient.post('/api/admin/system-integrations/search-test', {}),
  testEmbedding: () => apiClient.post('/api/admin/system-integrations/embedding-test', {}),
  testRerank: () => apiClient.post('/api/admin/system-integrations/rerank-test', {}),
  testMap: () => apiClient.post('/api/admin/system-integrations/map-test', {}),
  testVision: () => apiClient.post('/api/admin/system-integrations/vision-test', {}),

  // Redis 集群（独立页）
  getRedisConfig: () => apiClient.get('/api/admin/redis/config'),
  updateRedisConfig: (payload) => apiClient.put('/api/admin/redis/config', payload),
  getRedisStatus: () => apiClient.get('/api/admin/redis/status'),
  testRedisAll: () => apiClient.post('/api/admin/redis/test', {}),
  testRedisOne: (name) => apiClient.post(`/api/admin/redis/test/${encodeURIComponent(name)}`, {}),
  deleteRedisInstance: (name) => apiClient.delete(`/api/admin/redis/instances/${encodeURIComponent(name)}`),

  // 采集中心
  getIngestionOverview: () => apiClient.get('/api/admin/listing-ingestion/overview'),
  getCrawlerPlugins: () => apiClient.get('/api/admin/listing-ingestion/crawler-plugins'),
  runCrawlerPlugin: (pluginId, payload = {}) =>
    apiClient.post(`/api/admin/listing-ingestion/crawler-plugins/${pluginId}/run`, payload),
  stopCrawlerPlugin: (pluginId) =>
    apiClient.post(`/api/admin/listing-ingestion/crawler-plugins/${pluginId}/stop`),
  getCrawlerSchedules: () => apiClient.get('/api/admin/listing-ingestion/crawler-schedules'),
  updateCrawlerSchedule: (pluginId, payload) =>
    apiClient.put(`/api/admin/listing-ingestion/crawler-schedules/${pluginId}`, payload),
  runDueCrawlerSchedules: () =>
    apiClient.post('/api/admin/listing-ingestion/crawler-schedules/run-due'),

  // 房源管理
  getListings: (params) => apiClient.get('/api/admin/listings', { params }),
  getListingDetail: (listingId) =>
    apiClient.get(`/api/admin/listings/${encodeURIComponent(listingId)}`),
  updateListing: (listingId, payload) =>
    apiClient.put(`/api/admin/listings/${encodeURIComponent(listingId)}`, payload),
  deleteListing: (listingId) =>
    apiClient.delete(`/api/admin/listings/${encodeURIComponent(listingId)}`),

  // RAG 配置 + 平台索引操作
  getRagConfig: () => apiClient.get('/api/admin/rag/config'),
  updateRagConfig: (payload) => apiClient.put('/api/admin/rag/config', payload),
  indexListings: (payload) => apiClient.post('/api/admin/rag/qdrant/index-listings', payload),

  // 向量库（platform / userImport 统一接口，store 参数后端路由）
  getQdrantStatus: (store = 'platform') => apiClient.get(`/api/admin/vector-stores/${store}/status`),
  getQdrantPoints: (store, params) => apiClient.get(`/api/admin/vector-stores/${store}/points`, { params }),
  getQdrantPoint: (store, id) => apiClient.get(`/api/admin/vector-stores/${store}/points/${encodeURIComponent(id)}`),
  deleteQdrantPoint: (store, id) => apiClient.delete(`/api/admin/vector-stores/${store}/points/${encodeURIComponent(id)}`),
  addQdrantPoints: (listingIds) => apiClient.post('/api/admin/vector-stores/platform/points/batch', { listingIds }),
  searchQdrant: (store, payload) => apiClient.post(`/api/admin/vector-stores/${store}/search`, payload),

  // Neo4j 图谱（platform / userImport 统一接口，store 参数后端路由）
  getGraphStatus: (store, city) => apiClient.get(`/api/admin/graph-stores/${store}/status`, { params: { city } }),
  getGraphConfig: (store) => apiClient.get(`/api/admin/graph-stores/${store}/config`),
  updateGraphConfig: (store, payload) => apiClient.put(`/api/admin/graph-stores/${store}/config`, payload),
  updateGraphInstance: (store, city, payload) => apiClient.put(`/api/admin/graph-stores/${store}/instances/${encodeURIComponent(city)}`, payload),
  deleteGraphInstance: (store, city) => apiClient.delete(`/api/admin/graph-stores/${store}/instances/${encodeURIComponent(city)}`),
  getGraphNodes: (store, params) => apiClient.get(`/api/admin/graph-stores/${store}/nodes`, { params }),
  getGraphNode: (store, nodeId, city) => apiClient.get(`/api/admin/graph-stores/${store}/nodes/${nodeId}`, { params: { city } }),
  createGraphNode: (store, payload) => apiClient.post(`/api/admin/graph-stores/${store}/nodes`, payload),
  updateGraphNode: (store, nodeId, payload) => apiClient.put(`/api/admin/graph-stores/${store}/nodes/${nodeId}`, payload),
  deleteGraphNode: (store, nodeId, city) => apiClient.delete(`/api/admin/graph-stores/${store}/nodes/${nodeId}`, { params: { city } }),
  queryGraph: (store, payload) => apiClient.post(`/api/admin/graph-stores/${store}/query`, payload),
  syncGraphListings: (store, payload) => apiClient.post(`/api/admin/graph-stores/${store}/sync-listings`, payload),
  syncGraphAll: (store) => apiClient.post(`/api/admin/graph-stores/${store}/sync-all`, {}),
  syncGraphCity: (store, city) => apiClient.post(`/api/admin/graph-stores/${store}/sync-city/${encodeURIComponent(city)}`, {}),
  getGraphSyncStatus: (store) => apiClient.get(`/api/admin/graph-stores/${store}/sync-status`),
  clearGraph: (store, city) => apiClient.post(`/api/admin/graph-stores/${store}/clear`, {}, { params: { city } }),

  // Neo4j 保活（Aura Free 闲置 72h 暂停；每日 23:03 自动跑，此处手动触发/查状态）
  getNeo4jKeepAlive: () => apiClient.get('/api/admin/graph-stores/platform/keep-alive'),
  runNeo4jKeepAlive: (rounds) => apiClient.post('/api/admin/graph-stores/platform/keep-alive', { rounds }),

  // 保留旧接口向后兼容
  getNeo4jConfig: () => apiClient.get('/api/admin/graph/neo4j/config'),
  updateNeo4jConfig: (payload) => apiClient.put('/api/admin/graph/neo4j/config', payload),
  updateNeo4jInstance: (city, payload) => apiClient.put(`/api/admin/graph/neo4j/instances/${encodeURIComponent(city)}`, payload),
  deleteNeo4jInstance: (city) => apiClient.delete(`/api/admin/graph/neo4j/instances/${encodeURIComponent(city)}`),
  getNeo4jStatus: (city) =>
    apiClient.get(city ? `/api/admin/graph/neo4j/status?city=${encodeURIComponent(city)}` : '/api/admin/graph/neo4j/status'),
  queryNeo4j: (payload) => apiClient.post('/api/admin/graph/neo4j/query', payload),
  syncListingsToNeo4j: (payload) => apiClient.post('/api/admin/graph/neo4j/sync-listings', payload),
  getNeo4jNodes: (params) => apiClient.get('/api/admin/graph/neo4j/nodes', { params }),
  getNeo4jNode: (nodeId, city) => apiClient.get(`/api/admin/graph/neo4j/nodes/${nodeId}`, { params: { city } }),
  createNeo4jNode: (payload) => apiClient.post('/api/admin/graph/neo4j/nodes', payload),
  updateNeo4jNode: (nodeId, payload) => apiClient.put(`/api/admin/graph/neo4j/nodes/${nodeId}`, payload),
  deleteNeo4jNode: (nodeId, city) => apiClient.delete(`/api/admin/graph/neo4j/nodes/${nodeId}`, { params: { city } }),
}
