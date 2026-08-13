/**
 * 筛选条：一行排布筛选控件 + 提交按钮，回车触发查询。
 */
import { SelectChevron } from '../../../components/ui/Input.jsx'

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

/** 筛选条内的紧凑下拉框 */
export function FilterSelect({ label, className = 'w-40', children, ...rest }) {
  return (
    <label className={['block', className].join(' ')}>
      <span className="mb-1 block text-xs font-medium text-foam">{label}</span>
      <span className="relative block">
        <select
          className={[
            'h-9 w-full cursor-pointer appearance-none truncate rounded-[var(--radius-field)] border-2 border-abyss bg-hull pl-3 pr-8 text-sm text-ink-900',
            'transition hover:border-mid focus:border-track focus:shadow-fresnel',
          ].join(' ')}
          {...rest}
        >
          {children}
        </select>
        <SelectChevron className="right-2.5" />
      </span>
    </label>
  )
}

export default FilterBar
