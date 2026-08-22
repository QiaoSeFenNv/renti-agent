'use strict'

/**
 * 探测目标站点列表页：输出 title / body 长度 / 候选选择器计数 / 样例链接与图片。
 * 用法：node scripts/probe_source.cjs --url https://sh.58.com/chuzu/ --label wuba
 */

const {
  log,
  launchBrowser,
  newStealthPage,
  parseCommonArgs,
  fail,
} = require('./lib/crawler_common.cjs')

function parseArgs(argv) {
  const out = parseCommonArgs(argv, {})
  out.label = 'probe'
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--label') out.label = argv[++i]
  }
  return out
}

async function main() {
  const opts = parseArgs(process.argv)
  if (!opts.url) throw new Error('需要 --url')
  const browser = await launchBrowser(opts.noProxy)
  try {
    const page = await newStealthPage(browser, { blockImages: false })
    log('[' + opts.label + '] goto ' + opts.url)
    await page.goto(opts.url, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await new Promise((r) => setTimeout(r, 2500))
    const dump = await page.evaluate(() => {
      const abs = (href) => {
        if (!href) return ''
        if (/^https?:/i.test(href)) return href
        if (href.startsWith('//')) return 'https:' + href
        try {
          return new URL(href, location.href).toString()
        } catch (e) {
          return href
        }
      }
      const pick = (sel, n = 5) =>
        Array.from(document.querySelectorAll(sel))
          .slice(0, n)
          .map((el) => ({
            tag: el.tagName,
            className: (el.className || '').toString().slice(0, 120),
            text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
            href: abs(el.getAttribute('href') || (el.querySelector && el.querySelector('a') && el.querySelector('a').getAttribute('href')) || ''),
            img: abs(
              (el.querySelector && el.querySelector('img') && (el.querySelector('img').getAttribute('data-src') || el.querySelector('img').getAttribute('src'))) ||
                '',
            ),
          }))
      const count = (sel) => document.querySelectorAll(sel).length
      return {
        title: document.title,
        url: location.href,
        bodyLen: document.body ? document.body.innerText.length : 0,
        bodySample: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 400),
        counts: {
          a: count('a'),
          img: count('img'),
          li: count('li'),
          article: count('article'),
          listItem: count('[class*="list"] [class*="item"], [class*="house"], [class*="rent"], .list-item, .item'),
        },
        samples: {
          rentLinks: pick('a[href*="zufang"], a[href*="chuzu"], a[href*="/house/"], a[href*="/zu/"], a[href*="rent"]', 8),
          cards: pick('li, .item, [class*="list-item"], [class*="house-item"], [class*="content__list--item"]', 8),
        },
      }
    })
    process.stdout.write(JSON.stringify({ ok: true, label: opts.label, dump }, null, 2) + '\n')
  } finally {
    await browser.close().catch(() => {})
  }
}

main().catch((err) => {
  log(String(err && err.stack ? err.stack : err))
  fail(err)
})
