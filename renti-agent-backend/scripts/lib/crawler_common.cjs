'use strict'

/**
 * 共享：puppeteer-core 解析、Chrome 路径、代理、CLI 参数、JSON 输出。
 * 供 wuba / wawj / fang / brand apartment 等 ingest 脚本复用。
 */

const path = require('path')
const fs = require('fs')

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const SH_DISTRICTS = [
  '浦东', '闵行', '徐汇', '静安', '黄浦', '长宁', '普陀', '虹口', '杨浦',
  '宝山', '嘉定', '松江', '青浦', '奉贤', '金山', '崇明',
]

function log(msg) {
  process.stderr.write(String(msg) + '\n')
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function jitter(min, max) {
  return Math.floor(min + Math.random() * (max - min))
}

function resolvePuppeteer() {
  // __dirname = scripts/lib → 上三级到仓库根
  const candidates = [
    (process.env.PUPPETEER_MODULE || '').trim(),
    'puppeteer-core',
    path.resolve(__dirname, '..', '..', '..', 'renti-agent-front', 'node_modules', 'puppeteer-core'),
    path.resolve(__dirname, '..', '..', 'renti-agent-front', 'node_modules', 'puppeteer-core'),
    path.resolve(__dirname, '..', 'node_modules', 'puppeteer-core'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      return require(candidate)
    } catch (err) {
      /* next */
    }
  }
  throw new Error('找不到 puppeteer-core：请在 renti-agent-front 安装，或设置 PUPPETEER_MODULE')
}

function resolveChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return candidates[1]
}

function parseCommonArgs(argv, defaults = {}) {
  const out = {
    provider: defaults.provider || '',
    pages: defaults.pages ?? 2,
    limit: defaults.limit ?? 80,
    output: defaults.output || 'items',
    districts: '',
    url: '',
    noProxy: false,
    detailImages: defaults.detailImages ?? 24,
    requestDelayMs: defaults.requestDelayMs ?? 8000,
    detailDelayMs: defaults.detailDelayMs ?? 3500,
    brand: defaults.brand || '',
  }
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--provider') out.provider = argv[++i]
    else if (a === '--pages') out.pages = parseInt(argv[++i], 10)
    else if (a === '--limit') out.limit = parseInt(argv[++i], 10)
    else if (a === '--output') out.output = argv[++i]
    else if (a === '--districts') out.districts = argv[++i]
    else if (a === '--url') out.url = argv[++i]
    else if (a === '--no-proxy') out.noProxy = true
    else if (a === '--detail-images') out.detailImages = parseInt(argv[++i], 10)
    else if (a === '--request-delay-ms') out.requestDelayMs = parseInt(argv[++i], 10)
    else if (a === '--detail-delay-ms') out.detailDelayMs = parseInt(argv[++i], 10)
    else if (a === '--brand') out.brand = argv[++i]
  }
  out.pages = Math.max(1, Math.min(200, Number.isFinite(out.pages) ? out.pages : 200))
  out.limit = Math.max(1, Math.min(50000, Number.isFinite(out.limit) ? out.limit : 10000))
  out.detailImages = Math.max(0, Math.min(100, Number.isFinite(out.detailImages) ? out.detailImages : 24))
  // 直调开放接口的源节奏比无头渲染快一个数量级，各脚本用 defaults.minDelayMs 声明自己的下限
  const minDelay = defaults.minDelayMs ?? 3000
  out.requestDelayMs = boundedDelayMs(out.requestDelayMs, defaults.requestDelayMs ?? 8000, minDelay, 30000)
  out.detailDelayMs = boundedDelayMs(out.detailDelayMs, defaults.detailDelayMs ?? 3500, minDelay, 30000)
  return out
}

async function launchBrowser(noProxy) {
  const puppeteer = resolvePuppeteer()
  const chrome = resolveChrome()
  const proxy = noProxy ? '' : (process.env.CRAWLER_PROXY || 'http://127.0.0.1:7897')
  const args = [
    '--window-size=1440,900',
    '--disable-gpu',
    '--no-first-run',
    '--no-sandbox',
    '--disable-blink-features=AutomationControlled',
    '--lang=zh-CN',
  ]
  if (proxy) args.push('--proxy-server=' + proxy)
  log('[crawler] chrome=' + chrome + ' proxy=' + (proxy || '(none)'))
  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: 'new',
    args,
    defaultViewport: { width: 1440, height: 900 },
  })
  return browser
}

async function newStealthPage(browser, { blockImages = true } = {}) {
  const page = await browser.newPage()
  await page.setUserAgent(UA)
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'zh-CN,zh;q=0.9' })
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined })
  })
  if (blockImages) {
    await page.setRequestInterception(true)
    page.on('request', (req) => {
      const type = req.resourceType()
      if (type === 'image' || type === 'font' || type === 'media') req.abort()
      else req.continue()
    })
  }
  return page
}

function absoluteUrl(base, href) {
  if (!href) return ''
  if (/^https?:\/\//i.test(href)) return href
  if (href.startsWith('//')) return 'https:' + href
  try {
    return new URL(href, base).toString()
  } catch (err) {
    return href
  }
}

function guessDistrict(text) {
  const raw = text || ''
  for (const d of SH_DISTRICTS) {
    if (raw.includes(d)) return d
  }
  return ''
}

function ziroomPageUrl(base, page) {
  const clean = String(base || '').split('?')[0].replace(/\/+$/, '')
  return page <= 1 ? clean + '/' : clean + '/p' + page + '/'
}

function boundedDelayMs(value, fallback, minimum = 2500, maximum = 30000) {
  const parsed = Number(value)
  const safe = Number.isFinite(parsed) ? Math.round(parsed) : fallback
  return Math.max(minimum, Math.min(maximum, safe))
}

function accessRestrictionReason({ title = '', bodyText = '' } = {}) {
  const pageTitle = String(title).trim()
  const body = String(bodyText)
  const text = pageTitle + '\n' + body
  if (/验证码|安全验证|人机验证|captcha/i.test(text)) return 'captcha'
  if (/^(登录|用户登录|账号登录)$/.test(pageTitle) || /请登录后|登录后继续|请先登录/.test(body)) return 'login'
  if (/访问异常|访问受限|请求过于频繁|操作频繁|稍后再试|too many requests/i.test(text)) return 'rate_limited'
  return ''
}

function listingImageKey(rawUrl) {
  const value = String(rawUrl || '').trim()
  try {
    const parsed = new URL(value)
    let pathname = parsed.pathname
    if (/^(?:imgpro|resbimg)\.ziroom\.com$/i.test(parsed.hostname)) {
      pathname = pathname.replace(/_C_\d{3,4}_\d{3,4}_Q\d+.*$/i, '')
    }
    if (/^renter-file\.52mf\.com$/i.test(parsed.hostname)) {
      pathname = pathname.replace(/_q\d+$/i, '')
    }
    return parsed.hostname.toLowerCase() + pathname
  } catch (err) {
    return value.split(/[?#]/, 1)[0]
  }
}

function imageVariantPixels(rawUrl) {
  const value = String(rawUrl || '')
  const match = value.match(/\/(\d+)x(\d+)c?\.(?:jpe?g|png|webp)(?:[?#]|$)/i)
    || value.match(/_C_(\d{3,4})_(\d{3,4})_Q\d+/i)
  return match ? Number(match[1]) * Number(match[2]) : 0
}

function dedupeListingImageUrls(urls) {
  const result = []
  const positions = new Map()
  for (const rawUrl of urls || []) {
    const url = String(rawUrl || '').trim()
    if (!/^https?:\/\//i.test(url)) continue
    const key = listingImageKey(url)
    const existingIndex = positions.get(key)
    if (existingIndex === undefined) {
      positions.set(key, result.length)
      result.push(url)
      continue
    }
    if (imageVariantPixels(url) > imageVariantPixels(result[existingIndex])) {
      result[existingIndex] = url
    }
  }
  return result
}

/**
 * 各站图片 CDN 上房源实拍与品牌 logo、标签图标、头像、占位图混在一起。
 * 规则与 Java 侧 ListingQualityPolicy.IMAGE_RULES 一一对应，改一处必须同步另一处。
 * hosts=白名单主机，pathMust=路径必含片段之一，pathDeny=命中即判非房源图。
 */
const PROVIDER_IMAGE_RULES = {
  // 房源图统一在 ke-image.ljcdn.com（/lease-image/ 贝壳优选、/rent-front-image/ 链家、/wanjia/ 公寓）；
  // 同名路径下的 image1.ljcdn.com 是列表页标签图标（~2KB），不在白名单内
  beike: { hosts: ['ke-image.ljcdn.com'], pathMust: [], pathDeny: [] },
  lianjia: { hosts: ['ke-image.ljcdn.com'], pathMust: [], pathDeny: [] },
  ziroom: { hosts: ['imgpro.ziroom.com', 'resbimg.ziroom.com', 'vr.ziroom.com'], pathMust: [], pathDeny: [] },
  // renter-file.52mf.com/brand/ 是品牌 logo；imgs.52mf.com.cn 全是设施图标
  mofang: { hosts: ['renter-file.52mf.com'], pathMust: ['/store/'], pathDeny: ['/brand/'] },
  // s.longfor.com / s1.longfor.com 是站点素材，房源图走 OSS 资源桶
  guanyu: { hosts: ['goyoo-assets.longfor.com'], pathMust: [], pathDeny: [] },
  // hsp/static 是文章与站点素材，qnimg1 是用户头像；房源相册在 hp（新）与 imageN（旧房源）
  wellcee: {
    hosts: ['hp.wellcee.com', 'image1.wellcee.com', 'image2.wellcee.com',
      'image3.wellcee.com', 'image4.wellcee.com', 'image5.wellcee.com'],
    pathMust: [],
    pathDeny: [],
  },
}

function isListingImageUrl(provider, rawUrl) {
  const rule = PROVIDER_IMAGE_RULES[String(provider || '').toLowerCase()]
  if (!rule) return false
  let parsed
  try {
    parsed = new URL(String(rawUrl || '').trim())
  } catch (err) {
    return false
  }
  if (!/^https?:$/.test(parsed.protocol)) return false
  const host = parsed.hostname.toLowerCase()
  if (!rule.hosts.includes(host)) return false
  const path = parsed.pathname.toLowerCase()
  if (rule.pathDeny.some((deny) => path.includes(deny))) return false
  if (rule.pathMust.length > 0 && !rule.pathMust.some((must) => path.includes(must))) return false
  if (provider === 'ziroom') {
    return host === 'vr.ziroom.com'
      ? path.includes('/realsee_edit/media_files/')
      : /_C_\d{3,4}_\d{3,4}_Q\d+/i.test(parsed.pathname)
  }
  return true
}

/**
 * CDN 档位归一，与 Java 侧 ListingNormalizer.upgradeImageUrl 对齐。
 * ljcdn 统一换成 .780x439.jpg 档而不是剥掉尺寸：/lease-image/ 剥掉可用，但 /110000-inspection/ 剥掉会 403。
 * 冠寓 OSS 原图有 4-6MB，卡片用不上，统一压到 s_1080（约 340KB）；已带处理参数的原样保留。
 */
function upgradeImageUrl(rawUrl) {
  const url = String(rawUrl || '')
  if (url.includes('ljcdn.com/')) return url.replace(/\.\d{2,4}x\d{2,4}\.(?:jpe?g|png|webp)$/i, '.780x439.jpg')
  if (url.includes('renter-file.52mf.com/')) return url.replace(/_q\d+$/i, '')
  if (url.includes('goyoo-assets.longfor.com/') && !url.includes('x-oss-process=')) {
    return url + '?x-oss-process=image/resize,s_1080/interlace,1/format,jpg'
  }
  return url
}

/** 取该源的有效房源图（升原图 → 去重 → 白名单过滤 → 截前 limit 张）。 */
function providerImageFilter(provider, urls, limit = 2) {
  return dedupeListingImageUrls((urls || []).map(upgradeImageUrl))
    .filter((url) => isListingImageUrl(provider, url))
    .slice(0, limit)
}

function writeItems(provider, items, errors = []) {
  process.stdout.write(
    JSON.stringify({
      ok: items.length > 0,
      provider,
      items,
      errors,
    }) + '\n',
  )
}

function fail(error) {
  process.stdout.write(JSON.stringify({ ok: false, error: String(error && error.message ? error.message : error), items: [] }) + '\n')
  process.exitCode = 1
}

module.exports = {
  UA,
  SH_DISTRICTS,
  log,
  sleep,
  jitter,
  resolvePuppeteer,
  resolveChrome,
  parseCommonArgs,
  launchBrowser,
  newStealthPage,
  absoluteUrl,
  guessDistrict,
  ziroomPageUrl,
  boundedDelayMs,
  accessRestrictionReason,
  dedupeListingImageUrls,
  isListingImageUrl,
  upgradeImageUrl,
  providerImageFilter,
  writeItems,
  fail,
}
