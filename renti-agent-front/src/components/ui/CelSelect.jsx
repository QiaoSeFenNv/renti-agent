import { Children, useEffect, useId, useRef, useState } from 'react'

/**
 * 赛璐珞下拉选择：墨线描边 + 块状投影触发器，泡沫白底 + 墨线描边弹出面板。
 * 选项 hover 描边赛道绿、选中深渊蓝。点击外部或 Esc 关闭，键盘上下选择。
 *
 * 兼容两种用法：
 *  - <CelSelect value onChange>{options.map(o=><option/>)}</CelSelect>   （沿用 SelectField 写法）
 *  - <CelSelect value onChange options={[{value,label}]} />               （直接传数组）
 */
export function CelSelect({ value, onChange, children, options, id: idProp, className = '', 'aria-label': ariaLabel }) {
  const autoId = useId()
  const id = idProp ?? autoId
  const rootRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  // 归一化选项列表：优先用 options prop，否则从 children <option> 提取。
  // 用 React.Children.toArray 扁平化嵌套数组（map 产生的数组被嵌入 children 时是嵌套结构），
  // 并自动过滤 boolean/null（如 cond && <option/> 的 false 分支）。
  const items = options
    ? options
    : Children.toArray(children)
        .filter((c) => c?.type === 'option')
        .map((c) => ({ value: c.props.value, label: c.props.children }))

  const selected = items.find((it) => String(it.value) === String(value))
  const selectedLabel = selected ? selected.label : (items[0]?.label ?? '')

  // 点击外部关闭
  useEffect(() => {
    if (!open) return undefined
    const handler = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  // 打开时把激活项对齐到当前选中
  useEffect(() => {
    if (open && selected) {
      const idx = items.findIndex((it) => String(it.value) === String(selected.value))
      setActiveIndex(idx >= 0 ? idx : 0)
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (item) => {
    onChange?.({ target: { value: item.value } })
    setOpen(false)
  }

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      setOpen(false)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
      } else {
        setActiveIndex((i) => Math.min(i + 1, items.length - 1))
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      if (items[activeIndex]) pick(items[activeIndex])
    }
  }

  return (
    <div ref={rootRef} className={['relative', className].join(' ')} id={id}>
      {/* 触发器：赛璐珞墨线描边 + 块状投影 */}
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKeyDown}
        className="cel-trigger field-surface flex h-[var(--field-h)] w-full cursor-pointer items-center justify-between truncate rounded-[var(--radius-field)] border-2 border-abyss px-3 text-left text-[length:var(--field-fs)] transition duration-75 hover:border-crest focus:border-track focus:shadow-fresnel focus:outline-none"
      >
        <span className="truncate">{selectedLabel || <span className="text-ink-400">请选择…</span>}</span>
        <Chevron open={open} />
      </button>
      {/* 弹出面板：泡沫白底 + 墨线描边 + 块状投影 */}
      {open && items.length > 0 && (
        <ul
          role="listbox"
          className="cel-panel absolute z-50 mt-1.5 max-h-60 w-full overflow-auto rounded-[var(--radius-field)] border-2 border-abyss py-1 shadow-[3px_3px_0_0_#0B1021]"
        >
          {items.map((item, index) => {
            const isSel = String(item.value) === String(value)
            const isAct = index === activeIndex
            return (
              <li
                key={item.value}
                role="option"
                aria-selected={isSel}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => pick(item)}
                className={[
                  'flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[length:var(--field-fs)] transition-colors',
                  isSel ? 'cel-option-selected' : '',
                  isAct && !isSel ? 'cel-option-active' : '',
                ].join(' ')}
              >
                <span
                  className={[
                    'inline-block h-1.5 w-1.5 shrink-0 rounded-full',
                    isSel ? 'bg-track' : 'bg-transparent',
                  ].join(' ')}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function Chevron({ open }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className={[
        'pointer-events-none ml-2 h-4 w-4 shrink-0 text-ink-400 transition-transform',
        open ? 'rotate-180' : '',
      ].join(' ')}
    >
      <path
        fillRule="evenodd"
        d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
        clipRule="evenodd"
      />
    </svg>
  )
}

export default CelSelect
