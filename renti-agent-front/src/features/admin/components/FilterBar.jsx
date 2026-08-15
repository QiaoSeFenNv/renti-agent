/**
 * 筛选条：一行排布筛选控件 + 提交按钮，回车触发查询。
 */
import { CelSelect } from '../../../components/ui/CelSelect.jsx'

function FilterBar({ onSubmit, children, className = '' }) {
  return (
    <form
      className={['flex flex-wrap items-end gap-3', className].join(' ')}
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit?.()
      }}
    >
      {children}
    </form>
  )
}

/** 筛选条内的紧凑输入框 */
export function FilterInput({ label, className = 'w-44', ...rest }) {
  return (
    <label className={['block', className].join(' ')}>
      <span className="mb-1 block text-xs font-medium text-foam">{label}</span>
      <input
        className="h-9 w-full rounded-[var(--radius-field)] border-2 border-abyss bg-hull px-3 text-sm text-ink-900 transition placeholder:text-ink-300 focus:border-track focus:shadow-fresnel"
        {...rest}
      />
    </label>
  )
}

/** 筛选条内的紧凑下拉框（赛璐珞风格） */
export function FilterSelect({ label, className = 'w-40', children, ...rest }) {
  return (
    <label className={['block', className].join(' ')}>
      <span className="mb-1 block text-xs font-medium text-foam">{label}</span>
      <CelSelect {...rest}>{children}</CelSelect>
    </label>
  )
}

export default FilterBar
