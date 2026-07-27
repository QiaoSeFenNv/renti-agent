'use strict'

/**
 * 房天下「上海租房」列表抓取器（Node + puppeteer-core）。
 *
 * 列表卡片为 dl.list（class 含 hiddenMap），字段：标题/区域-商圈-小区/户型面积/价格/封面。
 * 详情页 /chuzu/{type}_{id}_1.htm 补相册。输出 snake_case items 供 FangShanghaiPlugin import。
 *
 * 用法：
 *   node scripts/fang_ingest.cjs --pages 2 --limit 80 --output items
 *   node scripts/fang_ingest.cjs --url https://sh.zu.fang.com/house/a21/ --pages 1
 */

const {
  log,
  sleep,
  jitter,
  parseCommonArgs,
  launchBrowser,
  newStealthPage,
  absoluteUrl,
  guessDistrict,
  accessRestrictionReason,
  dedupeListingImageUrls,
  writeItems,
  fail,
} = require('./lib/crawler_common.cjs')

const DEFAULT_BASE = 'https://sh.zu.fang.com/house/'
const SH_DISTRICTS = [
  '浦东', '闵行', '徐汇', '静安', '黄浦', '长宁', '普陀', '虹口', '杨浦',
  '宝山', '嘉定', '松江', '青浦', '奉贤', '金山', '崇明', '闸北',
]

function pageUrl(base, page) {
  const clean = String(base || DEFAULT_BASE).split('?')[0].replace(/\/+$/, '')
  // 房天下分页：/house/i3{page}/ 或 /house/a21-i3{page}/
  if (page <= 1) return clean + '/'
  if (/\/i3\d+\/?$/.test(clean)) {
    return clean.replace(/\/i3\d+\/?$/, '') + '/i3' + page + '/'
  }
  return clean + '/i3' + page + '/'
}

function extractFangCards() {
  const abs = (href) => {
    if (!href) return ''
    if (/^https?:/i.test(href)) return href
    if (href.startsWith('//')) return 'https:' + href
    try {
      return new URL(href, location.origin).toString()
    } catch (e) {
      return href
    }
  }
  const clean = (t) => (t || '').replace(/\s+/g, ' ').trim()
  const districts = [
    '浦东', '闵行', '徐汇', '静安', '黄浦', '长宁', '普陀', '虹口', '杨浦',
    '宝山', '嘉定', '松江', '青浦', '奉贤', '金山', '崇明', '闸北',
  ]
  const rows = []
  for (const dl of document.querySelectorAll('dl.list')) {
    // 跳过筛选项等非房源 dl
    if (!dl.className || !String(dl.className).includes('hiddenMap')) continue
    const text = clean(dl.innerText)
    if (!text || text.length < 20) continue

    // 标题优先 p.title；详情链接可能在标题或封面图上
    const titleA = dl.querySelector('p.title a')
    const linkA =
      titleA ||
      dl.querySelector('dt.img a[href*="/chuzu/"]') ||
      dl.querySelector('a[href*="/chuzu/"]')
    if (!linkA) continue
    const href = abs(linkA.getAttribute('href') || '')
    if (!/\/chuzu\//i.test(href)) continue
    let title = clean((titleA && (titleA.getAttribute('title') || titleA.textContent)) || '')
    if (!title) {
      // 列表文本首行通常是标题
      title = clean(text.split(/(整租|合租)/)[0] || text).slice(0, 80)
    }

    let externalId = ''
    const dt = dl.querySelector('dt[data-ajax], dt.img')
    const ajax = dt ? dt.getAttribute('data-ajax') || '' : ''
    const mId = ajax.match(/"HouseId"\s*:\s*"(\d+)"/) || href.match(/\/chuzu\/\d+_(\d+)_/)
    if (mId) externalId = mId[1]
    if (!externalId) externalId = href

    const priceEl = dl.querySelector('span.price, .price')
    let rentPrice = 0
    if (priceEl) {
      const n = parseInt(String(priceEl.textContent || '').replace(/[^\d]/g, ''), 10)
      if (Number.isFinite(n)) rentPrice = n
    }
    if (!rentPrice) {
      const pm = text.match(/(\d{3,6})\s*元/)
      if (pm) rentPrice = parseInt(pm[1], 10)
    }

    let layout = ''
    let areaSqm = 0
    let rentType = '整租'
    const meta = text.match(/(整租|合租)\s*\|\s*([^|]+)\s*\|\s*([\d.]+)\s*㎡/)
    if (meta) {
      rentType = meta[1]
      layout = clean(meta[2])
      areaSqm = Math.round(parseFloat(meta[3]))
    } else {
      const lm = text.match(/(\d+)\s*室\s*(\d+)\s*厅/)
      if (lm) layout = lm[1] + '室' + lm[2] + '厅'
      const am = text.match(/([\d.]+)\s*㎡/)
      if (am) areaSqm = Math.round(parseFloat(am[1]))
      if (/合租/.test(text)) rentType = '合租'
    }

    let district = ''
    let businessArea = ''
    let community = ''
    // 位置常见：p.add 内多个 a，或整段「徐汇-衡山路-华琦公寓」
    const addP = dl.querySelector('p.add, dd.info p.add, p.gray6')
    const locText = clean(addP ? addP.innerText : '')
    const locLinks = addP
      ? Array.from(addP.querySelectorAll('a'))
          .map((a) => clean(a.textContent))
          .filter(Boolean)
      : []
    if (locLinks.length >= 3) {
      district = locLinks[0]
      businessArea = locLinks[1]
      community = locLinks[2]
    } else if (locLinks.length === 2) {
      district = locLinks[0]
      community = locLinks[1]
    } else {
      const parts = locText.split(/[-－—|/]/).map(clean).filter(Boolean)
      if (parts.length >= 3) {
        district = parts[0]
        businessArea = parts[1]
        community = parts[2]
      } else if (parts.length === 2) {
        district = parts[0]
        community = parts[1]
      } else if (parts.length === 1) {
        community = parts[0]
      }
    }
    if (!district) {
      for (const d of districts) {
        if (text.includes(d) || locText.includes(d)) {
          district = d
          break
        }
      }
    }
    if (district === '闸北') district = '静安'
    if (!community || community === district) {
      community = title ? title.slice(0, 40) : community
    }

    let nearestMetro = '待补充'
    let metroDistanceM = 999
    const metroM = text.match(/距([^\s约]+站)约(\d+)米/)
    if (metroM) {
      nearestMetro = metroM[1]
      metroDistanceM = parseInt(metroM[2], 10)
    }

    const img = dl.querySelector('dt img, img.lazyload, img')
    let image = abs(
      (img &&
        (img.getAttribute('data-original') ||
          img.getAttribute('data-src') ||
          img.getAttribute('src'))) ||
        '',
    )
    // 过滤 loading 占位
    if (/loading\d+|\/esf\/zu\/img\/|sprite|logo/i.test(image)) image = ''
    const images = image ? [image] : []

    rows.push({
      external_id: String(externalId),
      title: title || community || '房天下租房',
      district,
      business_area: businessArea,
      community: community || district || '待补充',
      rent_price: rentPrice,
      layout,
      area_sqm: areaSqm,
      rent_type: rentType,
      nearest_metro: nearestMetro,
      metro_distance_m: metroDistanceM,
      url: href,
      image: images[0] || '',
      images,
      provider: 'fang',
      source: 'fang_shanghai',
    })
  }
  return rows
}

async function enrichDetailImages(page, items, detailImages, detailDelayMs) {
  if (detailImages <= 0) return null
  const targets = items.filter((it) => (it.images || []).length < 4 && it.url).slice(0, detailImages)
  if (!targets.length) return null
  log('[fang_ingest] 详情页补图：' + targets.length + ' 条')
  for (const it of targets) {
    try {
      await page.goto(it.url, { waitUntil: 'domcontentloaded', timeout: 40000 })
      await sleep(jitter(700, 1400))
      const diag = await page.evaluate(() => ({
        title: document.title,
        bodyText: document.body ? document.body.innerText.slice(0, 4000) : '',
      }))
      const restriction = accessRestrictionReason(diag)
      if (restriction) {
        log('[fang_ingest] 详情页触发访问限制，停止补图：' + restriction)
        return { url: it.url, reason: restriction }
      }
      const gallery = await page.evaluate(() => {
        const abs = (href) => {
          if (!href) return ''
          if (/^https?:/i.test(href)) return href
          if (href.startsWith('//')) return 'https:' + href
          try {
            return new URL(href, location.origin).toString()
          } catch (e) {
            return href
          }
        }
        const noise = /loading|logo|icon|sprite|qr|avatar|\/esf\/zu\/img\/|lbtn|rbtn|fs\.png|sc\.png|jb\.png|static\.soufunimg\.com\/esf/i
        const urls = []
        for (const img of document.querySelectorAll('img')) {
          const src = abs(
            img.getAttribute('data-original') ||
              img.getAttribute('data-src') ||
              img.getAttribute('src') ||
              '',
          )
          if (
            /^https?:/i.test(src) &&
            /soufunimg|fangimg|cdnsfb|yzwthouse|imgwcs/i.test(src) &&
            !noise.test(src) &&
            !urls.includes(src)
          ) {
            urls.push(src)
          }
          if (urls.length >= 60) break
        }
        return urls
      })
      if (gallery.length) {
        const merged = dedupeListingImageUrls([...gallery, ...(it.images || [])])
        it.images = merged.slice(0, 15)
        it.image = it.images[0]
      }
    } catch (err) {
      log('[fang_ingest] 详情补图失败 ' + it.url + '：' + err.message)
    }
    await sleep(jitter(detailDelayMs, detailDelayMs + Math.max(1000, Math.round(detailDelayMs / 2))))
  }
  return null
}

async function crawl(baseUrl, maxPages, limit, noProxy, detailImages, requestDelayMs, detailDelayMs) {
  const browser = await launchBrowser(noProxy)
  const seen = new Set()
  const items = []
  const errors = []
  try {
    const page = await newStealthPage(browser, { blockImages: true })
    for (let p = 1; p <= maxPages; p++) {
      const url = pageUrl(baseUrl, p)
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 50000 })
        await page.waitForSelector('dl.list', { timeout: 15000 }).catch(() => {})
        await sleep(jitter(800, 1500))
        const diag = await page.evaluate(() => ({
          title: document.title,
          bodyText: document.body ? document.body.innerText.slice(0, 4000) : '',
        }))
        const restriction = accessRestrictionReason(diag)
        if (restriction) {
          errors.push(url + ': access_restricted_' + restriction)
          log('[fang_ingest] 访问限制 @ ' + url + '：' + restriction + '，停止本次采集')
          return { items, errors }
        }
        const rows = await page.evaluate(extractFangCards)
        if (!rows.length) {
          log('[fang_ingest] 0 卡片 @ ' + url + ' title="' + diag.title + '" bodyLen=' + diag.bodyText.length)
          errors.push(url + ': empty')
          break
        }
        let added = 0
        for (const row of rows) {
          const key = row.external_id || row.url
          if (!key || seen.has(key)) continue
          seen.add(key)
          items.push(row)
          added++
          if (items.length >= limit) break
        }
        log('[fang_ingest] ' + url + ' → +' + added + ' (累计 ' + items.length + ')')
        if (added === 0 || items.length >= limit) break
      } catch (err) {
        errors.push(url + ': ' + String(err.message || err).slice(0, 120))
        log('[fang_ingest] 抓取失败 ' + url + '：' + err.message)
        break
      }
      await sleep(jitter(requestDelayMs, requestDelayMs + Math.max(1500, Math.round(requestDelayMs / 2))))
    }
    const detailRestriction = await enrichDetailImages(page, items, detailImages, detailDelayMs)
    if (detailRestriction) {
      errors.push(detailRestriction.url + ': access_restricted_' + detailRestriction.reason)
    }
  } finally {
    await browser.close().catch(() => {})
  }
  return { items, errors }
}

async function main() {
  const opts = parseCommonArgs(process.argv, {
    provider: 'fang',
    pages: 2,
    limit: 80,
    detailImages: 24,
  })
  const baseUrl = opts.url && opts.url.startsWith('http') ? opts.url : DEFAULT_BASE
  log(
    '[fang_ingest] base=' +
      baseUrl +
      ' pages≤' +
      opts.pages +
      ' limit=' +
      opts.limit +
      ' detailImages=' +
      opts.detailImages +
      ' requestDelayMs=' +
      opts.requestDelayMs +
      ' detailDelayMs=' +
      opts.detailDelayMs,
  )
  const { items, errors } = await crawl(
    baseUrl, opts.pages, opts.limit, opts.noProxy, opts.detailImages, opts.requestDelayMs, opts.detailDelayMs,
  )
  if (opts.output === 'items') {
    writeItems('fang', items, errors)
  } else {
    log('[fang_ingest] 完成：' + items.length + ' 条，错误 ' + errors.length + ' 处')
  }
}

main().catch((err) => {
  log(String(err && err.stack ? err.stack : err))
  fail(err)
})
