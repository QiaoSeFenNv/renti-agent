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
  out.pages = Math.max(1, Math.min(10, Number.isFinite(out.pages) ? out.pages : 2))
  out.limit = Math.max(1, Math.min(500, Number.isFinite(out.limit) ? out.limit : 80))
  out.detailImages = Math.max(0, Math.min(100, Number.isFinite(out.detailImages) ? out.detailImages : 24))
  out.requestDelayMs = boundedDelayMs(out.requestDelayMs, 8000, 3000, 30000)
  out.detailDelayMs = boundedDelayMs(out.detailDelayMs, 3500, 2500, 30000)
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
    if (/\.soufunimg\.com$/i.test(parsed.hostname) && /\/viewimage\//i.test(pathname)) {
      pathname = pathname.replace(/\/\d+x\d+c?\.(?:jpe?g|png|webp)$/i, '/')
    }
    if (/^(?:imgpro|resbimg)\.ziroom\.com$/i.test(parsed.hostname)) {
      pathname = pathname.replace(/_C_\d{3,4}_\d{3,4}_Q\d+.*$/i, '')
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
    if (/^https?:\/\/newsimgw\.soufunimg\.com\/cms\//i.test(url)) continue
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

function isZiroomPropertyImageUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim())
    if (!/^https?:$/.test(parsed.protocol)) return false
    const host = parsed.hostname.toLowerCase()
    if (host === 'vr.ziroom.com') {
      return parsed.pathname.includes('/realsee_edit/media_files/')
    }
    return (
      (host === 'imgpro.ziroom.com' || host === 'resbimg.ziroom.com') &&
      /_C_\d{3,4}_\d{3,4}_Q\d+/i.test(parsed.pathname)
    )
  } catch (err) {
    return false
  }
}

function filterZiroomPropertyImageUrls(urls) {
  return dedupeListingImageUrls(urls).filter(isZiroomPropertyImageUrl)
}

function mergeZiroomPropertyImageUrls(listUrls, galleryUrls) {
  const listImages = filterZiroomPropertyImageUrls(listUrls)
  const galleryImages = filterZiroomPropertyImageUrls(galleryUrls)
  if (listImages.length > 0) {
    return filterZiroomPropertyImageUrls([...listImages, ...galleryImages])
  }
  if (galleryImages.length > 1) {
    return [galleryImages[1], galleryImages[0], ...galleryImages.slice(2)]
  }
  return galleryImages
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
  filterZiroomPropertyImageUrls,
  mergeZiroomPropertyImageUrls,
  writeItems,
  fail,
}
