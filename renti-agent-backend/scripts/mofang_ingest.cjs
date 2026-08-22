#!/usr/bin/env node
/**
 * 魔方公寓「上海」采集器（无需登录、无签名、无 cookie）。
 *
 * 入口：www.52mf.com/searchRoom 实际是把 legacy.52mf.com 的找房页嵌进 iframe，其 pc-api 完全开放：
 *   列表 POST /pc-api/es/v1/listStoreByEsSearchBaseDataForPc
 *        body {"sortType":"1001","locationCodes":[],"pageNum":N,"pageSize":30}
 *        城市默认上海（不接受 cityCode 之类的参数，实测传了也无效），上海共 262 家门店
 *   详情 POST /pc-api/store/v1/findStoreDetail?storeCode=XXXXX  body {}
 *        给 roomTypeList（房型名/面积区间/起租价/会员价/房型实拍/余量）与 pictureList（门店实拍）
 *
 * 公开面只到「门店 × 房型」粒度（单间房号需登录 App），故每个房型出一条中转房源，
 * 详情跳 www.52mf.com/storeDetail/{storeCode}。
 *
 * 注意：详情接口有频控，间隔 <2s 会返回非 JSON 的拒绝页；默认 3.5s 间隔，全量约 15 分钟。
 *
 * 用法：node scripts/mofang_ingest.cjs --limit 3000 --request-delay-ms 3500 --output items
 */
'use strict'

const {
  UA,
  parseCommonArgs,
  guessDistrict,
  providerImageFilter,
  log,
  sleep,
  jitter,
  writeItems,
  fail,
} = require('./lib/crawler_common.cjs')

const LIST_API = 'https://legacy.52mf.com/pc-api/es/v1/listStoreByEsSearchBaseDataForPc'
const DETAIL_API = 'https://legacy.52mf.com/pc-api/store/v1/findStoreDetail'
const STORE_PAGE = 'https://www.52mf.com/storeDetail/'
// 实测 pageSize>100 会返回空数组，30 与站点自身请求一致
const PAGE_SIZE = 30
const MAX_PAGES = 40

const HEADERS = {
  'User-Agent': UA,
  'Content-Type': 'application/json',
  Accept: 'application/json',
  Referer: 'https://legacy.52mf.com/',
  Origin: 'https://legacy.52mf.com',
}

/** POST JSON，带重试；频控时返回的不是 JSON，退避后重试。 */
async function postJson(url, body, retries, backoffMs) {
  let lastError = null
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(url, { method: 'POST', headers: HEADERS, body: JSON.stringify(body || {}) })
      const text = await res.text()
      let parsed
      try {
        parsed = JSON.parse(text)
      } catch (err) {
        throw new Error('非 JSON 响应（疑似频控）：' + text.slice(0, 80))
      }
      if (parsed.code !== 1) throw new Error('code=' + parsed.code + ' msg=' + parsed.message)
      return parsed.data
    } catch (err) {
      lastError = err
      if (attempt < retries - 1) await sleep(backoffMs * (attempt + 1))
    }
  }
  throw lastError
}

/** 翻页取全部门店（该接口只服务上海，无需也无法按城市过滤）。 */
async function fetchStores(errors) {
  const stores = []
  for (let pageNum = 1; pageNum <= MAX_PAGES; pageNum++) {
    let data
    try {
      data = await postJson(LIST_API, { sortType: '1001', locationCodes: [], pageNum, pageSize: PAGE_SIZE }, 3, 2000)
    } catch (err) {
      errors.push('门店列表第 ' + pageNum + ' 页：' + String(err.message).slice(0, 120))
      break
    }
    const rows = (data && data.dataList) || []
    stores.push(...rows)
    const page = (data && data.page) || {}
    log('[mofang] 门店列表 p' + pageNum + ' → +' + rows.length + '（累计 ' + stores.length + '/' + (page.total || '?') + '）')
    if (rows.length === 0 || page.isEnd === 1 || pageNum >= (page.totalPage || MAX_PAGES)) break
    await sleep(jitter(600, 1200))
  }
  return stores
}

/** "20-23㎡" / "27㎡" → 下限整数；解析不出返回 0。 */
function areaLowerBound(text) {
  const match = String(text || '').match(/\d+(?:\.\d+)?/)
  return match ? Math.round(Number(match[0])) : 0
}

function priceOf(roomType, store) {
  const candidates = [roomType.originPrice, roomType.memberPrice, store.originPrice, store.memberPrice]
  for (const value of candidates) {
    const price = Math.round(Number(value))
    if (Number.isFinite(price) && price > 0) return price
  }
  return 0
}

/** 门店 + 房型 → 采集标准 snake_case 行。 */
function toRow(store, detail, roomType) {
  const address = String(detail.address || store.address || '')
  const storeName = String(detail.storeName || store.storeName || '')
  const roomTypeName = String(roomType.roomTypeName || '').trim()
  const businessArea = ((detail.storeBusinessDistrictList || store.storeBusinessDistrictList || [])[0] || '')
    .replace(/地区$/, '')
  // 房型实拍优先，门店相册补第二张；providerImageFilter 会剥 _q50 压缩档并挡掉 /brand/ 品牌图
  const images = providerImageFilter('mofang', [
    roomType.coverPicUrl,
    ...(detail.pictureList || []).map((picture) => picture && picture.originPic),
    store.coverPicUrl,
  ])
  const tags = [
    detail.brandName || store.brandName,
    ...(roomType.roomTypeLabelList || []),
    ...(detail.storeLabelList || store.storeLabelList || []),
  ].filter(Boolean).slice(0, 8)

  return {
    external_id: store.storeCode + ':' + (roomType.roomTypeCode || roomTypeName),
    title: roomTypeName ? storeName + ' · ' + roomTypeName : storeName,
    // 品牌公寓没有小区概念，用门店名占位——跨源指纹靠它区分，留空会退化成「坐标格+价格档」而误合并
    community: storeName,
    // 约一成门店的 address 不带「上海市」前缀而直接以行政区开头，两者 guessDistrict 都能命中；
    // 极少数只写路名的门店退而从门店名里找区名，仍找不到就留空（候选滞留待人工补）
    district: guessDistrict(address) || guessDistrict(storeName),
    business_area: businessArea,
    rent_price: priceOf(roomType, store),
    layout: roomTypeName,
    area_sqm: areaLowerBound(roomType.roomTypeArea),
    rent_type: '整租',
    longitude: Number(detail.lng || store.lng) || 0,
    latitude: Number(detail.lat || store.lat) || 0,
    tags,
    address,
    vacant_rooms: Number(roomType.unRentedNum) || 0,
    url: STORE_PAGE + store.storeCode,
    image: images[0] || '',
    images,
    provider: 'mofang',
    source: 'mofang_shanghai',
  }
}

async function main() {
  const args = parseCommonArgs(process.argv, {
    provider: 'mofang',
    limit: 3000,
    requestDelayMs: 3500,
    minDelayMs: 2000,
  })
  const errors = []
  const items = []
  const startedAt = Date.now()

  log('[mofang] limit=' + args.limit + ' delay=' + args.requestDelayMs + 'ms')
  const stores = (await fetchStores(errors)).filter((store) => store && store.storeCode)
  log('[mofang] 上海门店 ' + stores.length + ' 家，开始逐店取房型')

  for (const store of stores) {
    if (items.length >= args.limit) break
    let detail
    try {
      detail = await postJson(DETAIL_API + '?storeCode=' + encodeURIComponent(store.storeCode), {}, 3, 4000)
    } catch (err) {
      errors.push('门店 ' + store.storeCode + '：' + String(err.message).slice(0, 120))
      log('[mofang] 门店详情失败 ' + store.storeCode + '：' + err.message)
      await sleep(jitter(args.requestDelayMs, args.requestDelayMs + 1200))
      continue
    }
    const roomTypes = (detail && detail.roomTypeList) || []
    // 极少数门店未挂房型，退化为一条门店级房源，避免整店丢失
    const rows = roomTypes.length > 0
      ? roomTypes.map((roomType) => toRow(store, detail || {}, roomType))
      : [toRow(store, detail || {}, {})]
    for (const row of rows) {
      if (items.length >= args.limit) break
      items.push(row)
    }
    log('[mofang] ' + store.storeCode + ' ' + store.storeName + ' → +' + rows.length + '（累计 ' + items.length + '）')
    await sleep(jitter(args.requestDelayMs, args.requestDelayMs + 1200))
  }

  const elapsedMin = Math.round((Date.now() - startedAt) / 60000)
  const withoutDistrict = items.filter((item) => !item.district).length
  if (withoutDistrict > 0) {
    log('[mofang] ⚠ ' + withoutDistrict + ' 条无法解析行政区（地址只写路名），将滞留人工审核')
  }
  log('[mofang] 完成：' + stores.length + ' 家门店 → ' + items.length + ' 条房型，'
    + elapsedMin + ' 分钟，错误 ' + errors.length + ' 处')
  writeItems('mofang', items, errors)
}

main().catch(fail)
