/**
 * 站点「分页递归可达性」验收探针：只抓、不导入、不污染数据库。
 * 验证目标：源站列表接口可被分页递归抓空（空页收敛），即「攻下一个资源站点」的判定条件。
 *
 * 用法：node scripts/competition_probe.cjs --provider ziroom|beike|lianjia|fang [--pages 60] [--fast]
 * 输出：{ok, provider, pages, totalItems, uniqueItems, converged, stopReason, elapsedMin}
 */
'use strict'

const { execFile } = require('child_process')
const path = require('path')
const fs = require('fs')

const NODE = process.execPath
const SCRIPTS = {
  ziroom: 'ziroom_ingest.cjs',
  beike: 'beike_ingest.cjs',
  lianjia: 'beike_ingest.cjs',
  fang: 'fang_ingest.cjs',
}

function parseArgs(argv) {
  const out = { provider: 'ziroom', pages: 60, fast: false }
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--provider') out.provider = argv[++i]
    else if (argv[i] === '--pages') out.pages = parseInt(argv[++i], 10)
    else if (argv[i] === '--fast') out.fast = true
  }
  return out
}

function run(script, args) {
  return new Promise((resolve, reject) => {
    const child = execFile(NODE, [script, ...args], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error('exit ' + err.code + ': ' + String(stderr).slice(-300)))
      const start = stdout.indexOf('{')
      if (start < 0) return reject(new Error('no JSON output'))
      try {
        resolve(JSON.parse(stdout.slice(start)))
      } catch (e) {
        reject(new Error('bad JSON: ' + e.message))
      }
    })
    child.stderr.on('data', (d) => process.stderr.write(d))
  })
}

async function main() {
  const opts = parseArgs(process.argv)
  const script = path.resolve(__dirname, SCRIPTS[opts.provider])
  if (!fs.existsSync(script)) throw new Error('脚本不存在 ' + script)

  const startedAt = Date.now()
  const args = [
    '--provider', opts.provider,
    '--pages', String(opts.pages),
    '--limit', '10000',
    '--detail-images', '0',
    '--output', 'items',
  ]
  if (opts.fast) args.push('--request-delay-ms', '3000', '--detail-delay-ms', '2500')

  const result = await run(script, args)
  const items = result.items || []
  const unique = new Set(items.map((it) => it.external_id || it.url)).size
  const converged = (result.errors || []).filter((e) => !/access_restricted/.test(e)).length === 0
    && items.length < 10000 // 未到 limit 上限 → 自然收敛（空页/尾页停止）
  const restricted = (result.errors || []).find((e) => /access_restricted/.test(e))

  const report = {
    ok: !restricted && unique > 0,
    provider: opts.provider,
    pages: opts.pages,
    totalItems: items.length,
    uniqueItems: unique,
    converged,
    stopReason: restricted ? 'access_restricted' : (items.length >= 10000 ? 'limit_reached' : 'empty_page_converged'),
    errors: (result.errors || []).slice(0, 10),
    elapsedMin: Math.round((Date.now() - startedAt) / 60000),
    sample: items.slice(0, 2).map((it) => ({
      external_id: it.external_id, title: it.title, rent_price: it.rent_price,
      district: it.district, images: (it.images || []).length,
    })),
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n')
}

main().catch((err) => {
  process.stdout.write(JSON.stringify({ ok: false, error: String(err.message || err) }) + '\n')
  process.exit(1)
})
