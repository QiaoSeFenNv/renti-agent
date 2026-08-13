/**
 * 基础按钮：赛璐璐竞速风（中蓝纯色 + 左上带状白高光 + 墨线描边 + 块状投影）。
 *
 * primary   中蓝主行动（左上带状白高光）
 * secondary 深海蓝次级操作（泡沫白描边）
 * ghost     纯文字弱按钮
 * danger    珊瑚红破坏性操作
 * dark      墨黑反白按钮
 *
 * @param {object} props
 * @param {'primary'|'secondary'|'ghost'|'danger'|'dark'} [props.variant]
 * @param {'sm'|'md'|'lg'} [props.size]
 * @param {boolean} [props.loading] 加载中（禁用并显示旋转图标）
 * @param {boolean} [props.block] 占满整行
 */
function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  block = false,
  disabled = false,
  className = '',
  children,
  type = 'button',
  ...rest
}) {
  const variants = {
    primary: [
      'bg-mid text-foam cel-ink shadow-ink',
      'hover:bg-crest hover:text-hull',
      'active:translate-x-[4px] active:translate-y-[4px] active:shadow-none',
    ].join(' '),
    secondary: [
      'bg-abyss text-foam cel-ink shadow-ink',
      'hover:bg-mid',
      'active:translate-x-[4px] active:translate-y-[4px] active:shadow-none',
    ].join(' '),
    ghost: 'text-crest hover:bg-abyss hover:text-foam',
    danger: [
      'bg-coral text-foam cel-ink shadow-ink',
      'hover:brightness-110',
      'active:translate-x-[4px] active:translate-y-[4px] active:shadow-none',
    ].join(' '),
    dark: 'bg-hull text-foam cel-ink shadow-ink hover:bg-abyss',
  }
  // 尺寸读 CSS 变量：前台用 :root 的宽松值，后台（[data-ui="admin"]）覆盖成紧凑值。
  const sizes = {
    sm: 'h-[var(--ctl-h-sm)] px-[var(--ctl-px-sm)] text-[length:var(--ctl-fs-sm)] gap-1.5',
    md: 'h-[var(--ctl-h-md)] px-[var(--ctl-px-md)] text-[length:var(--ctl-fs-md)] gap-2',
    lg: 'h-[var(--ctl-h-lg)] px-[var(--ctl-px-lg)] text-[length:var(--ctl-fs-lg)] gap-2',
  }

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={[
        'relative inline-flex select-none items-center justify-center overflow-hidden rounded-[var(--radius-control)] font-medium',
        'transition-[background-color,transform,box-shadow] duration-75 ease-out',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-track',
        'disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:hover:translate-x-0 disabled:hover:translate-y-0 disabled:hover:brightness-100',
        variants[variant] ?? variants.primary,
        sizes[size] ?? sizes.md,
        block ? 'w-full' : '',
        className,
      ].join(' ')}
      {...rest}
    >
      {loading && (
        <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
        </svg>
      )}
      <span className="relative z-10 inline-flex items-center gap-[inherit]">{children}</span>
    </button>
  )
}

export default Button
