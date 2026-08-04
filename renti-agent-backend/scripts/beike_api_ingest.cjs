#!/usr/bin/env node
/**
 * 贝壳找房 / 链家「上海租房」列表接口采集器（无需登录、无验证码）。
 *
 * 突破点：PC 站 sh.zu.ke.com 的子路径（/zufang/pg2、/zufang/jingan、详情页）全部 302 到
 * clogin.ke.com 登录墙，但贝壳 C 端 App 的列表接口 `app.api.ke.com/Rentplat/v1/house/list`
 * 对匿名请求完全开放（status 0、含 total≈46000、单条 60+ 字段），offset 上限 3000。
 *
 * 分桶铺满 offset<3000 的窗口：筛选走 `condition` 参数，取值就是 ke.com PC 站的 URL 段
 * （行政区拼音 `pudong`、租金档 `rp1`-`rp8`、居室 `l1`-`l4`…），**多个条件用斜杠拼接**
 * （`pudong/rp7`，即 PC 站 /zufang/pudong/rp7/ 那条路径）。实测 `rent_price_min`、
 * `district_id` 之类的参数一律被接口忽略（total 恒为全城），别再往那个方向试。
 * 16 个行政区 × 8 个租金档 = 128 个桶，最大的 pudong/rp7 也只有 2273 条，全都在 offset 上限内。
 *
 * 接口一次返回全部品牌（贝壳优选/链家/贝壳公寓…），--brand 决定本次只留哪一边：
 *   --brand lianjia  只留 app_source_brand_name === '链家'
 *   --brand beike    只留其余品牌
 * 详情页无论 PC 还是 m 站都要登录，故图片只用列表页的 list_picture（剥掉尺寸后缀即原图），
 * App deeplink 存进 detail_scheme 备用。
 *
 * 输出：{"ok":true,"provider":"beike","items":[...]}（snake_case），供插件 importRows。
 *
 * 用法：node scripts/beike_api_ingest.cjs --brand lianjia --limit 10000 --output items
 */
'use strict'

const {
  parseCommonArgs,
  providerImageFilter,
  log,
  sleep,
  jitter,
  writeItems,
  fail,
} = require('./lib/crawler_common.cjs')

const API = 'https://app.api.ke.com/Rentplat/v1/house/list'
// 城市可由 --city-id / --city-slug 覆盖（默认上海）；slug 决定详情跳转子域（sh/fz…）
let CITY_ID = 310000
let CITY_SLUG = 'sh'
const PAGE_SIZE = 30
const OFFSET_CAP = 3000
// 深分页到尾部时列表会开始自重复，用「本桶新房源占比」提前截断
const BUCKET_STALL_RATIO = 0.15
const LIANJIA_BRAND = '链家'

// 整租 / 合租（rent_type 是少数几个被接口认的独立参数）
const RENT_TYPES = { 200600000001: '整租', 200600000002: '合租' }
// 租金档：ke.com 的 rp1-rp8，八档相加≈全城 total
const PRICE_BANDS = ['rp1', 'rp2', 'rp3', 'rp4', 'rp5', 'rp6', 'rp7', 'rp8']
// 行政区：ke.com 的拼音段，16 个相加正好等于全城 total（互不重叠）
const DISTRICTS = [
  'pudong', 'minhang', 'xuhui', 'jingan', 'huangpu', 'changning', 'putuo', 'hongkou',
  'yangpu', 'baoshan', 'jiading', 'songjiang', 'qingpu', 'fengxian', 'jinshan', 'chongming',
]

const PROXY = process.env.CRAWLER_PROXY || 'http://127.0.0.1:7897'
// Node 原生 fetch 不接受 proxy agent，用 undici（puppeteer 依赖自带）走代理，失败则直连
let fetchImpl = fetch
try {
  const { ProxyAgent, fetch: undiciFetch } = require(resolveUndici())
  fetchImpl = (url, opts) => undiciFetch(url, { ...opts, dispatcher: new ProxyAgent(PROXY) })
} catch (err) {
  log('[beike_api] 无 undici，回退全局 fetch（可能不走代理）')
}

function resolveUndici() {
  const path = require('path')
  try {
    return require.resolve('undici', {
      paths: [path.resolve(__dirname, '..', '..', 'renti-agent-front', 'node_modules')],
    })
  } catch (err) {
    return 'undici'
  }
}

/** 单页拉取，带重试。 */
async function fetchPage(params, retries = 3) {
  const qs = new URLSearchParams({ city_id: String(CITY_ID), limit: String(PAGE_SIZE), ...params })
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetchImpl(`${API}?${qs}`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Pixel 7) Beike/3.02.0',
          Accept: 'application/json',
        },
      })
      const body = await res.json()
      if (body && body.status === 0 && body.data) return body.data
      throw new Error('status=' + (body && body.status) + ' msg=' + (body && body.msg))
    } catch (err) {
      if (attempt === retries - 1) throw err
      await sleep(jitter(1500, 3000))
    }
  }
  return { list: [] }
}

/** 该条是否属于本次要采的品牌。 */
function matchesBrand(item, brand) {
  const isLianjia = String(item.app_source_brand_name || '') === LIANJIA_BRAND
  return brand === 'lianjia' ? isLianjia : !isLianjia
}

/** 链家房源在链家站有自己的规范链接；其余走贝壳站。 */
function detailUrl(item, brand) {
  if (brand === 'lianjia' && item.lianjia_house_code) {
    return 'https://' + CITY_SLUG + '.lianjia.com/zufang/' + item.lianjia_house_code + '.html'
  }
  return item.pc_url || 'https://' + CITY_SLUG + '.zu.ke.com/zufang/' + item.house_code + '.html'
}

/** 接口 item → 采集标准 snake_case 行。 */
function toRow(item, brand) {
  const rentType = RENT_TYPES[item.rent_type] || (String(item.rent_type).endsWith('2') ? '合租' : '整租')
  // house_type_tags 里是列表页标签图标 PNG，不是房源图；只认 list_picture
  const images = providerImageFilter(brand, [item.list_picture])
  const tags = (item.house_tags || []).map((tag) => tag && tag.name).filter(Boolean).slice(0, 8)
  return {
    external_id: item.house_code || '',
    title: item.house_title || '',
    district: item.district_name || '',
    business_area: item.bizcircle_name || '',
    community: item.resblock_name || '',
    rent_price: parseInt(item.rent_price_listing, 10) || 0,
    layout: item.layout || '',
    area_sqm: Math.round(parseFloat(item.rent_area)) || 0,
    rent_type: rentType,
    orientation: item.frame_orientation || '',
    tags,
    url: detailUrl(item, brand),
    image: images[0] || '',
    images,
    // 详情页需登录，保留移动端链接与 App deeplink 供前端将来做兜底跳转
    m_url: item.m_url || '',
    detail_scheme: item.detail_scheme || '',
    lianjia_house_code: item.lianjia_house_code || '',
    brand_name: item.app_source_brand_name || '',
    gov_certified: false,
    provider: brand,
    source: brand + '_shanghai',
  }
}

/** 一个桶（condition 组合）分页到空或 offset 上限；新增占比连续过低判定为该桶已枯竭。 */
async function crawlBucket(condition, state, options) {
  let offset = 0
  let consecutiveEmpty = 0
  let stallPages = 0
  let truncated = false
  while (state.items.length < options.limit) {
    if (offset >= OFFSET_CAP) {
      truncated = true
      break
    }
    const data = await fetchPage({ condition, offset: String(offset) })
    const list = data.list || []
    if (list.length === 0) {
      consecutiveEmpty++
      if (consecutiveEmpty >= 2) break
    } else {
      consecutiveEmpty = 0
      let fresh = 0
      for (const item of list) {
        const key = item.house_code
        if (!key || state.seen.has(key)) continue
        state.seen.add(key)
        fresh++
        if (!matchesBrand(item, options.brand)) continue
        state.items.push(toRow(item, options.brand))
        if (state.items.length >= options.limit) break
      }
      // 新增占比连续低 → 该桶真实库存已见底（后续都是重复页）
      stallPages = fresh / list.length < BUCKET_STALL_RATIO ? stallPages + 1 : 0
      if (stallPages >= 3) break
    }
    offset += PAGE_SIZE
    await sleep(jitter(options.requestDelayMs, options.requestDelayMs + 800))
  }
  // 桶大到撞上 offset 上限就说明这一档还有没捞到的房源，必须显式说出来而不是当作跑完
  if (truncated) log('[beike_api] ⚠ 桶 ' + condition + ' 撞到 offset 上限 ' + OFFSET_CAP + '，该桶未取完')
}

async function main() {
  const args = parseCommonArgs(process.argv, {
    provider: 'beike',
    brand: 'beike',
    limit: 12000,
    requestDelayMs: 800,
    minDelayMs: 300,
  })
  const brand = args.brand === 'lianjia' ? 'lianjia' : 'beike'
  // 城市与分桶行政区覆盖：--city-id 350100 --city-slug fz --districts gulou,taijiang,…
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--city-id') CITY_ID = parseInt(process.argv[++i], 10) || CITY_ID
    else if (process.argv[i] === '--city-slug') CITY_SLUG = String(process.argv[++i] || CITY_SLUG)
  }
  // --districts none：城市接口不支持行政区条件（如北京/深圳），只按租金档分桶
  const districts = args.districts === 'none'
    ? ['']
    : args.districts
      ? String(args.districts).split(',').map((d) => d.trim()).filter(Boolean)
      : DISTRICTS
  const options = { brand, limit: args.limit, requestDelayMs: args.requestDelayMs }
  const state = { seen: new Set(), items: [] }
  const errors = []
  const startedAt = Date.now()

  log(`[beike_api] city=${CITY_ID}(${CITY_SLUG}) brand=${brand} districts=${districts.length} limit=${options.limit} delay=${options.requestDelayMs}ms proxy=${PROXY}`)

  // 行政区 × 租金档 分桶铺满全城（上海 16×8=128 桶）
  outer:
  for (const district of districts) {
    for (const band of PRICE_BANDS) {
      const condition = district ? district + '/' + band : band
      try {
        await crawlBucket(condition, state, options)
      } catch (err) {
        errors.push(condition + ': ' + String(err.message).slice(0, 100))
        log('[beike_api] 桶失败 ' + condition + ' ' + err.message)
      }
      if (state.items.length >= options.limit) break outer
    }
    log(`[beike_api] ${district} 跑完 → 扫描 ${state.seen.size}，${brand} 命中 ${state.items.length}`)
  }
  // 合租量很小且不带行政区维度，单独兜一遍免得被上面的档位切漏
  if (state.items.length < options.limit) {
    for (const rentTypeCode of Object.keys(RENT_TYPES)) {
      try {
        await crawlBucket('rt' + rentTypeCode, state, options)
      } catch (err) {
        errors.push('rt' + rentTypeCode + ': ' + String(err.message).slice(0, 100))
      }
      if (state.items.length >= options.limit) break
    }
    log(`[beike_api] 租型兜底跑完 → 扫描 ${state.seen.size}，${brand} 命中 ${state.items.length}`)
  }

  const elapsedMin = Math.round((Date.now() - startedAt) / 60000)
  log(`[beike_api] 完成：扫描 ${state.seen.size} 条，${brand} 命中 ${state.items.length} 条，`
    + `${elapsedMin} 分钟，错误 ${errors.length} 处`)
  writeItems(brand, state.items, errors)
}

main().catch(fail)
