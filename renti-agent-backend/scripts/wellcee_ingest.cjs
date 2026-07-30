#!/usr/bin/env node
/**
 * Wellcee（唯心所寓）「上海」采集器（无需登录）。
 *
 * Wellcee 网页端没有房源列表页，/api/v3/frontend 的列表类接口一律返回「验签未通过」，
 * 签名由 SSR 端持有、前端 JS 里拿不到。可行入口是官方 sitemap：
 *   GET https://www.wellcee.com/__sitemap__/global-houses.xml  → 约 1.2 万个房源详情页
 *   GET https://www.wellcee.com/rent-apartment/{id}            → 页面内嵌 schema.org
 *                                                                RealEstateListing 结构化数据
 * JSON-LD 已含地址/行政区/租金/居室数/面积/相册/坐标，<title> 补出整租还是合租与地铁线。
 *
 * sitemap 是全国的、不分城市（抽样上海占约两成），脚本按 addressLocality 过滤上海，
 * 并把扫过的房源 id 记进 scripts/.wellcee-cursor.json，下次续跑不重复扫。
 *
 * 坐标是百度 BD-09：实测 4 条与高德 geocode 稳定相差 800-1100m 且方向一致，
 * 按 BD-09 → GCJ-02 换算后残差降到 0-195m（即地址点与楼栋点的正常差异）。
 *
 * 用法：node scripts/wellcee_ingest.cjs --limit 300 --output items
 */
'use strict'

const fs = require('fs')
const path = require('path')

const {
  UA,
  parseCommonArgs,
  providerImageFilter,
  log,
  sleep,
  jitter,
  writeItems,
  fail,
} = require('./lib/crawler_common.cjs')

const SITEMAP_URL = 'https://www.wellcee.com/__sitemap__/global-houses.xml'
const CURSOR_FILE = path.resolve(__dirname, '.wellcee-cursor.json')
const SHANGHAI = 'shanghai'

/**
 * Wellcee 的 addressRegion 是拼音，映射回本项目统一的中文区名（与 SH_DISTRICTS 对齐）。
 * 键只留字母：站点同一个区会写成 Jingan / Jing'an / Jing‘An（后者是 U+2018 弯引号）等多种形态。
 */
const DISTRICTS = {
  huangpu: '黄浦', xuhui: '徐汇', changning: '长宁', jingan: '静安',
  putuo: '普陀', hongkou: '虹口', yangpu: '杨浦', minhang: '闵行', baoshan: '宝山',
  jiading: '嘉定', pudong: '浦东', jinshan: '金山', songjiang: '松江', qingpu: '青浦',
  fengxian: '奉贤', chongming: '崇明',
}

function districtOf(region) {
  return DISTRICTS[String(region || '').toLowerCase().replace(/[^a-z]/g, '')] || ''
}

const X_PI = (Math.PI * 3000.0) / 180.0

/** 百度 BD-09 → 高德/腾讯 GCJ-02。 */
function bd09ToGcj02(longitude, latitude) {
  const x = longitude - 0.0065
  const y = latitude - 0.006
  const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI)
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI)
  return { longitude: z * Math.cos(theta), latitude: z * Math.sin(theta) }
}

async function fetchText(url, timeoutMs = 40000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return res.text()
}

function readCursor() {
  try {
    const parsed = JSON.parse(fs.readFileSync(CURSOR_FILE, 'utf8'))
    return new Set(Array.isArray(parsed.scannedIds) ? parsed.scannedIds : [])
  } catch (err) {
    return new Set()
  }
}

function writeCursor(scanned) {
  try {
    fs.writeFileSync(CURSOR_FILE, JSON.stringify({
      scannedIds: [...scanned],
      updatedAt: new Date().toISOString(),
    }), 'utf8')
  } catch (err) {
    log('[wellcee] 游标写入失败（不影响本次结果）：' + err.message)
  }
}

/** 相册 URL 带 ?e=过期时间&token=…，去掉后仍可访问且不会过期。 */
function stripSignature(url) {
  return String(url || '').split('?')[0]
}

/**
 * <title> 形如：
 * "Shanghai Xuhui 3-bedroom Whole apartment for Rent, ¥6900/month, Near Line 1, ... - Wellcee"
 * JSON-LD 里没有整租/合租与地铁线，只能从这里取。
 */
function parseTitle(html) {
  const match = html.match(/<title>([\s\S]*?)<\/title>/i)
  const title = match ? match[1] : ''
  const metro = title.match(/Near Line (\d+)/i)
  return {
    rentType: /shared apartment/i.test(title) ? '合租' : '整租',
    nearestMetro: metro ? metro[1] + '号线' : '',
  }
}

function parseJsonLd(html) {
  const match = html.match(/application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i)
  if (!match) return null
  try {
    const parsed = JSON.parse(match[1])
    return parsed && parsed['@type'] === 'RealEstateListing' ? parsed : null
  } catch (err) {
    return null
  }
}

/** 详情页 → 采集标准 snake_case 行；非上海或缺关键字段返回 null。 */
function toRow(houseId, url, html) {
  const listing = parseJsonLd(html)
  if (!listing) return null
  const address = listing.address || {}
  if (String(address.addressLocality || '').toLowerCase() !== SHANGHAI) return null

  const district = districtOf(address.addressRegion)
  const streetAddress = String(address.streetAddress || listing.name || '').trim()
  const { rentType, nearestMetro } = parseTitle(html)
  const rooms = Number(listing.numberOfRooms) || 0
  const baths = Number(listing.numberOfBathroomsTotal) || 0
  const geo = listing.geo || {}
  // JSON-LD 标的 unitCode 是 FTK（平方英尺），但数值实际是平方米（79 ㎡ 的三居不可能是 79 平方英尺）
  const areaSqm = Math.round(Number((listing.floorSize || {}).value)) || 0
  const images = providerImageFilter('wellcee', (listing.image || []).map(stripSignature))

  const converted = Number(geo.longitude) && Number(geo.latitude)
    ? bd09ToGcj02(Number(geo.longitude), Number(geo.latitude))
    : { longitude: 0, latitude: 0 }

  return {
    external_id: houseId,
    title: streetAddress + (rooms > 0 ? ' ' + rooms + '室' : ''),
    community: streetAddress,
    district,
    business_area: '',
    rent_price: Math.round(Number((listing.offers || {}).price)) || 0,
    layout: rooms > 0 ? rooms + '室' + (baths > 0 ? baths + '卫' : '') : '',
    area_sqm: areaSqm,
    rent_type: rentType,
    longitude: converted.longitude,
    latitude: converted.latitude,
    nearest_metro: nearestMetro,
    tags: (listing.amenityFeature || [])
      .filter((feature) => feature && feature.value)
      .map((feature) => feature.name)
      .filter(Boolean)
      .slice(0, 8),
    address: streetAddress,
    updated_at: String(listing.datePosted || '').slice(0, 10),
    url,
    image: images[0] || '',
    images,
    provider: 'wellcee',
    source: 'wellcee_shanghai',
  }
}

async function main() {
  const args = parseCommonArgs(process.argv, {
    provider: 'wellcee',
    limit: 300,
    requestDelayMs: 800,
    minDelayMs: 400,
  })
  const errors = []
  const items = []
  const startedAt = Date.now()

  log('[wellcee] limit=' + args.limit + ' delay=' + args.requestDelayMs + 'ms')
  const sitemap = await fetchText(SITEMAP_URL, 60000)
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
  const scanned = readCursor()
  const pending = urls.filter((url) => !scanned.has(url.split('/').pop()))
  log('[wellcee] sitemap ' + urls.length + ' 条，已扫 ' + scanned.size + ' 条，本次待扫 ' + pending.length + ' 条')

  let visited = 0
  for (const url of pending) {
    if (items.length >= args.limit) break
    const houseId = url.split('/').pop()
    visited++
    try {
      const row = toRow(houseId, url, await fetchText(url))
      scanned.add(houseId)
      if (row) items.push(row)
    } catch (err) {
      errors.push(houseId + '：' + String(err.message).slice(0, 100))
    }
    if (visited % 50 === 0) {
      log('[wellcee] 已扫 ' + visited + ' 页 → 上海 ' + items.length + ' 条')
      writeCursor(scanned)
    }
    await sleep(jitter(args.requestDelayMs, args.requestDelayMs + 400))
  }
  writeCursor(scanned)

  const elapsedMin = Math.round((Date.now() - startedAt) / 60000)
  const hitRate = visited > 0 ? Math.round((items.length / visited) * 100) : 0
  log('[wellcee] 完成：扫 ' + visited + ' 页 → 上海 ' + items.length + ' 条（命中 ' + hitRate + '%），'
    + elapsedMin + ' 分钟，错误 ' + errors.length + ' 处')
  if (items.length < args.limit && visited > 0) {
    log('[wellcee] ⚠ 未达 limit，sitemap 剩余 ' + Math.max(0, pending.length - visited) + ' 条未扫，可再次运行续跑')
  }
  writeItems('wellcee', items, errors)
}

main().catch(fail)
