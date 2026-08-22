import apiClient from './apiClient.js'

/**
 * 登录用户的工作台数据 API（含邀请码）。
 */
export const userService = {
  changePassword: (payload) => apiClient.post('/api/auth/change-password', payload),
  clearPreferences: () => apiClient.delete('/api/user/preferences'),

  getSettings: () => apiClient.get('/api/user/settings'),
  updateSettings: (settings) => apiClient.put('/api/user/settings', settings),
  testPersonalLlm: () => apiClient.post('/api/user/personal-llm/test'),

  getNotifications: () => apiClient.get('/api/user/notifications'),
  getUnreadNotificationCount: () => apiClient.get('/api/user/notifications/unread-count'),
  readNotification: (id) => apiClient.post(`/api/user/notifications/${id}/read`),
  readAllNotifications: () => apiClient.post('/api/user/notifications/read-all'),

  /* ---- 意见反馈 ---- */
  createFeedback: (content) => apiClient.post('/api/user/feedbacks', { content }),
  getFeedbacks: () => apiClient.get('/api/user/feedbacks'),
  deleteFeedback: (id) => apiClient.delete(`/api/user/feedbacks/${id}`),

  getFavorites: () => apiClient.get('/api/user/favorites'),
  saveFavorite: (payload) => apiClient.post('/api/user/favorites', payload),
  removeFavorite: (listingId) =>
    apiClient.delete(`/api/user/favorites/${encodeURIComponent(listingId)}`),

  getSavedPlaces: () => apiClient.get('/api/user/saved-places'),
  saveSavedPlace: (payload) => apiClient.post('/api/user/saved-places', payload),
  removeSavedPlace: (id) => apiClient.delete(`/api/user/saved-places/${id}`),

  getHistory: () => apiClient.get('/api/user/history'),
  clearHistory: () => apiClient.delete('/api/user/history'),

  getImportedListings: (city, page = 1, size = 10, q = '') =>
    apiClient.get('/api/user/imported-listings', { params: { city, page, size, q } }),
  deleteImportedListing: (listingId) =>
    apiClient.delete(`/api/user/imported-listings/${encodeURIComponent(listingId)}`),
  searchImportedListings: (text, city, limit) =>
    apiClient.get('/api/user/imported-listings/search', { params: { text, city, limit } }),
  getImportedListingDetail: (listingId, city) =>
    apiClient.get(`/api/user/imported-listings/${encodeURIComponent(listingId)}`, { params: { city } }),
  enrichImported: (listing, city) =>
    apiClient.post('/api/user/imported-listings/enrich', { listing, city }),
  saveImportedListing: (payload) => apiClient.post('/api/user/imported-listings', payload),
  clearImportedListings: (city) =>
    apiClient.delete('/api/user/imported-listings', { params: { city } }),
  /** 图片识别提取房源信息：传入 base64 图片，返回结构化字段 */
  extractFromImage: (payload) => apiClient.post('/api/user/imported-listings/extract', payload),

  /* ---- 邀请码 ---- */
  getInviteCodes: () => apiClient.get('/api/auth/invite-codes'),
  createInviteCode: () => apiClient.post('/api/auth/invite-codes'),
}