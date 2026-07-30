#!/usr/bin/env node
/**
 * 龙湖冠寓「上海」采集器（无需登录、无接口签名）。
 *
 * 冠寓官网是 Nuxt 服务端渲染，页面里的 window.__NUXT__ 负载已经把要的数据都带上了，
 * 不需要逆向接口：
 *   项目列表 GET https://www.iguanyu.com/sh/houselist        → projectList（上海 18 个项目）
 *            itemId/itemName/minPrice/area/longitude/latitude/addr/district/businessName/
 *            imgUrl/imgUrlList/subwayList/serversList
 *   项目详情 GET https://www.iguanyu.com/sh/guanyudetail/73/{itemId} → layoutList（房型）
 *            layoutId/roomType/area/minPrice/imgUrl
 *
 * 公开面只到「项目 × 房型」粒度（具体房号需登录 App），故每个房型出一条中转房源，
 * 详情跳 www.iguanyu.com/sh/guanyudetail/73/{itemId}。
 *
 * 坐标为高德系（GCJ-02）：项目 561 给 121.498156,30.913574，高德对同地址 geocode 得
 * 121.499086,30.915571，相差约 220m（同一楼盘不同取点）；若为百度 BD-09 会差 600m 以上。
 *
 * 用法：node scripts/guanyu_ingest.cjs --limit 500 --output items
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

const CITY_PATH = 'sh'
// 冠寓自己的上海城市 id，出现在项目详情路径里
const CITY_ID = '73'
const LIST_URL = 'https://www.iguanyu.com/' + CITY_PATH + '/houselist'
const DETAIL_URL = (itemId) => 'https://www.iguanyu.com/' + CITY_PATH + '/guanyudetail/' + CITY_ID + '/' + itemId

async function fetchHtml(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
  })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return res.text()
}

/**
 * 从 SSR 负载里取出某个 JSON 数组。按括号配平截取而不是 eval 整个 window.__NUXT__——
 * 后者等于执行远端代码，且负载里混有 undefined 之类的非 JSON 字面量。
 */
function extractJsonArray(html, key) {
  const marker = '"' + key + '":['
  const start = html.indexOf(marker)
  if (start < 0) return []
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start + marker.length - 1; i < html.length; i++) {
    const ch = html[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (inString) {
      if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '[' || ch === '{') depth++
    else if (ch === ']' || ch === '}') {
      depth--
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start + marker.length - 1, i + 1))
        } catch (err) {
          log('[guanyu] ' + key + ' 解析失败：' + err.message)
          return []
        }
      }
    }
  }
  return []
}

/** "¥1622-2109" / "¥6902" → 下限整数。 */
function priceLowerBound(text) {
  const match = String(text || '').match(/\d+/)
  return match ? Number(match[0]) : 0
}

/** "27㎡" / "27-34㎡" → 下限整数。 */
function areaLowerBound(text) {
  const match = String(text || '').match(/\d+(?:\.\d+)?/)
  return match ? Math.round(Number(match[0])) : 0
}

/** "距5号线奉贤新城200米" → { name: "5号线奉贤新城", distance: 200 }。 */
function parseSubway(text) {
  const raw = String(text || '').trim()
  if (!raw) return { name: '', distance: 0 }
  const match = raw.match(/^距?(.*?)(\d+)\s*(米|m|km|公里)$/i)
  if (!match) return { name: raw.replace(/^距/, ''), distance: 0 }
  const value = Number(match[2])
  const distance = /km|公里/i.test(match[3]) ? Math.round(value * 1000) : value
  return { name: match[1].trim(), distance }
}

/** 项目 + 房型 → 采集标准 snake_case 行。 */
function toRow(project, layout) {
  const itemName = String(project.itemName || '').trim()
  const roomType = String(layout.roomType || '').trim()
  const subway = parseSubway((project.subwayList || [])[0])
  // 房型图优先，项目相册补第二张；providerImageFilter 会剥 OSS 处理参数并挡掉站点素材
  const images = providerImageFilter('guanyu', [
    layout.imgUrl,
    project.imgUrl,
    ...(project.imgUrlList || []),
  ])

  return {
    external_id: project.itemId + ':' + (layout.layoutId || roomType),
    title: roomType ? itemName + ' · ' + roomType : itemName,
    // 品牌公寓没有小区概念，用项目名占位——跨源指纹靠它区分
    community: itemName,
    district: guessDistrict(project.district || '') || guessDistrict(project.addr || ''),
    business_area: String(project.businessName || '').trim(),
    rent_price: priceLowerBound(layout.minPrice || project.minPrice),
    layout: roomType,
    area_sqm: areaLowerBound(layout.area || project.area),
    rent_type: '整租',
    longitude: Number(project.longitude) || 0,
    latitude: Number(project.latitude) || 0,
    nearest_metro: subway.name,
    metro_distance_m: subway.distance,
    tags: (project.serversList || []).filter(Boolean).slice(0, 8),
    address: String(project.addr || ''),
    url: DETAIL_URL(project.itemId),
    image: images[0] || '',
    images,
    provider: 'guanyu',
    source: 'guanyu_shanghai',
  }
}

async function main() {
  const args = parseCommonArgs(process.argv, {
    provider: 'guanyu',
    limit: 500,
    requestDelayMs: 3000,
    minDelayMs: 1000,
  })
  const errors = []
  const items = []

  log('[guanyu] limit=' + args.limit + ' delay=' + args.requestDelayMs + 'ms')
  let projects
  try {
    projects = extractJsonArray(await fetchHtml(LIST_URL), 'projectList')
      .filter((project) => project && project.itemId)
  } catch (err) {
    throw new Error('项目列表抓取失败：' + err.message)
  }
  log('[guanyu] 上海项目 ' + projects.length + ' 个，开始逐项目取房型')

  for (const project of projects) {
    if (items.length >= args.limit) break
    let layouts = []
    try {
      layouts = extractJsonArray(await fetchHtml(DETAIL_URL(project.itemId)), 'layoutList')
        .filter((layout) => layout && (layout.layoutId || layout.roomType))
    } catch (err) {
      errors.push('项目 ' + project.itemId + '：' + String(err.message).slice(0, 120))
      log('[guanyu] 项目详情失败 ' + project.itemId + '：' + err.message)
    }
    // 房型拿不到时退化为一条项目级房源，避免整个项目丢失
    const rows = layouts.length > 0
      ? layouts.map((layout) => toRow(project, layout))
      : [toRow(project, {})]
    for (const row of rows) {
      if (items.length >= args.limit) break
      items.push(row)
    }
    log('[guanyu] ' + project.itemId + ' ' + project.itemName + ' → +' + rows.length + '（累计 ' + items.length + '）')
    await sleep(jitter(args.requestDelayMs, args.requestDelayMs + 1000))
  }

  log('[guanyu] 完成：' + projects.length + ' 个项目 → ' + items.length + ' 条房型，错误 ' + errors.length + ' 处')
  writeItems('guanyu', items, errors)
}

main().catch(fail)
