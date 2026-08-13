import { useId } from 'react'

/**
 * 文本输入框（含可选 label 与错误提示）：深色内嵌场 + 墨线描边，聚焦描边变赛道绿 + 菲涅尔。
 */
export function TextField({
  label,
  error,
  hint,
  className = '',
  inputClassName = '',
  id: idProp,
  ...rest
}) {
  const autoId = useId()
  const id = idProp ?? autoId
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-[length:var(--label-fs)] font-medium text-ink-700">
          {label}
        </label>
      )}
      <input
        id={id}
        className={[
          'h-[var(--field-h)] w-full rounded-[var(--radius-field)] border-2 bg-hull px-3 text-[length:var(--field-fs)] text-ink-900 transition duration-75',
          'placeholder:text-ink-400 focus:shadow-fresnel',
          error ? 'border-coral focus:border-coral' : 'border-abyss focus:border-track',
          inputClassName,
        ].join(' ')}
        aria-invalid={Boolean(error)}
        {...rest}
      />
      {error ? (
        <p className="mt-1.5 text-xs text-coral">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-ink-400">{hint}</p>
      ) : null}
    </div>
  )
}

/** 下拉框自定义箭头（原生箭头样式无法控制，统一替换） */
export function SelectChevron({ className = 'right-3' }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className={[
        'pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400 transition-colors',
        className,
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

/** 下拉选择框，样式与 TextField 对齐 */
export function SelectField({ label, error, className = '', id: idProp, children, ...rest }) {
  const autoId = useId()
  const id = idProp ?? autoId
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-[length:var(--label-fs)] font-medium text-ink-700">
          {label}
        </label>
      )}
      <span className="relative block">
        <select
          id={id}
          className={[
            'h-[var(--field-h)] w-full cursor-pointer appearance-none truncate rounded-[var(--radius-field)] border-2 bg-hull pl-3 pr-9 text-[length:var(--field-fs)] text-ink-900',
            'transition duration-75 focus:shadow-fresnel',
            error ? 'border-coral' : 'border-abyss hover:border-crest focus:border-track',
          ].join(' ')}
          {...rest}
        >
          {children}
        </select>
        <SelectChevron />
      </span>
      {error && <p className="mt-1.5 text-xs text-coral">{error}</p>}
    </div>
  )
}

export default TextField
