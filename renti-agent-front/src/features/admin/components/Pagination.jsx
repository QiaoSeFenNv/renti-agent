/**
 * 统一分页条：页码制（page/pageSize/totalPages），与后端分页响应对齐。
 *
 * 总页数已知时给出页码按钮 + 直接输入跳转（三万条房源只靠上一页/下一页翻不动）；
 * 总页数未知时退化为 hasMore 控制的前后翻页。
 *
 * @param {object} props
 * @param {number} props.page 当前页（1 基）
 * @param {number} [props.totalPages] 总页数（未知则用 hasMore 控制下一页）
 * @param {number} [props.total] 总条数（仅展示）
 * @param {boolean} [props.hasMore] totalPages 未知时，是否可翻下一页
 * @param {(page: number) => void} props.onChange
 */
import { useEffect, useState } from 'react'

/** 当前页附近的页码 + 首尾页，不连续处插入 'gap-*' 占位（渲染成不可点的省略号） */
function pageWindow(page, totalPages, span = 2) {
  const pages = new Set([1, totalPages])
  for (let p = page - span; p <= page + span; p += 1) {
    if (p >= 1 && p <= totalPages) pages.add(p)
  }
  const sorted = [...pages].sort((a, b) => a - b)
  const out = []
  sorted.forEach((p, index) => {
    if (index > 0 && p - sorted[index - 1] > 1) out.push(`gap-${p}`)
    out.push(p)
  })
  return out
}

function Pagination({
  page = 1,
  totalPages,
  total,
  hasMore,
  onChange,
  pageSize,
  pageSizeOptions = [5, 10, 15],
  onPageSizeChange,
  className = '',
}) {
  const known = typeof totalPages === 'number' && totalPages > 0
  const canPrev = page > 1
  const canNext = known ? page < totalPages : Boolean(hasMore)
  const [jump, setJump] = useState('')

  // 外部改页（翻页按钮、重新搜索）后清掉输入框里的残留值
  useEffect(() => setJump(''), [page])

  const go = (next) => {
    const target = known ? Math.min(Math.max(1, next), totalPages) : Math.max(1, next)
    if (target !== page) onChange(target)
  }

  const submitJump = () => {
    const parsed = Number.parseInt(jump, 10)
    if (Number.isFinite(parsed)) go(parsed)
    setJump('')
  }

  const btnCls = (enabled) =>
    [
      'inline-flex h-8 items-center rounded-full px-3 text-xs font-medium ring-1 ring-inset transition',
      enabled
        ? 'bg-white/[0.06] text-ink-700 ring-white/10 hover:bg-white/[0.1] hover:text-white'
        : 'cursor-not-allowed bg-white/[0.02] text-ink-300 ring-white/[0.06]',
    ].join(' ')

  const numCls = (active) =>
    [
      'inline-flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-xs font-medium ring-1 ring-inset transition',
      active
        ? 'bg-white/[0.14] text-white ring-white/20'
        : 'bg-white/[0.04] text-ink-600 ring-white/[0.08] hover:bg-white/[0.1] hover:text-white',
    ].join(' ')

  return (
    <div
      className={[
        'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 text-xs text-ink-400',
        className,
      ].join(' ')}
    >
      <span className="flex items-center gap-2">
        <span>
          {typeof total === 'number' ? `共 ${total} 条 · ` : ''}
          第 {page}
          {known ? `/${totalPages}` : ''} 页
        </span>
        {typeof onPageSizeChange === 'function' && (
          <label className="flex items-center gap-1">
            <span className="sr-only">每页条数</span>
            <select
              value={pageSize}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              className="h-7 rounded-full border-0 bg-white/[0.06] px-2 text-xs text-ink-600 ring-1 ring-inset ring-white/10 focus:ring-brand-500/60"
              aria-label="每页条数"
            >
              {pageSizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size} 条/页
                </option>
              ))}
            </select>
          </label>
        )}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btnCls(canPrev)} disabled={!canPrev} onClick={() => go(page - 1)}>
          上一页
        </button>

        {known && totalPages > 1 && (
          <div className="flex items-center gap-1">
            {pageWindow(page, totalPages).map((item) =>
              typeof item === 'number' ? (
                <button
                  key={item}
                  type="button"
                  className={numCls(item === page)}
                  aria-current={item === page ? 'page' : undefined}
                  aria-label={`第 ${item} 页`}
                  onClick={() => go(item)}
                >
                  {item}
                </button>
              ) : (
                <span key={item} className="px-1 text-ink-300" aria-hidden="true">
                  …
                </span>
              ),
            )}
          </div>
        )}

        <button type="button" className={btnCls(canNext)} disabled={!canNext} onClick={() => go(page + 1)}>
          下一页
        </button>

        {known && totalPages > 5 && (
          <span className="flex items-center gap-1">
            <input
              type="number"
              min={1}
              max={totalPages}
              value={jump}
              onChange={(event) => setJump(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  submitJump()
                }
              }}
              placeholder="页码"
              aria-label="跳转到指定页"
              className="h-8 w-16 rounded-full bg-black/30 px-3 text-center text-xs text-ink-800 outline-none ring-1 ring-inset ring-white/[0.08] placeholder:text-ink-300 focus:ring-white/20"
            />
            <button type="button" className={btnCls(jump !== '')} disabled={jump === ''} onClick={submitJump}>
              跳转
            </button>
          </span>
        )}
      </div>
    </div>
  )
}

export default Pagination
