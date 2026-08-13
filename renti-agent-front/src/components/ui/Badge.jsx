/**
 * 徽章/标签：硬边赛璐璐 Badge（方角、2px 墨线描边、纯色填充）。
 * tone 与业务语义解耦，由调用方决定映射；绿=在架 / 黄=待审 / 红=下架。
 */
const TONES = {
  brand: 'bg-mid text-foam',
  neutral: 'bg-hull text-foam',
  success: 'bg-track text-hull',
  warning: 'bg-sun text-hull',
  danger: 'bg-coral text-foam',
  info: 'bg-crest text-hull',
}

function Badge({ tone = 'neutral', className = '', children }) {
  return (
    <span
      className={[
        'inline-flex items-center gap-1 border-2 border-hull px-2 py-0.5 text-xs font-medium',
        TONES[tone] ?? TONES.neutral,
        className,
      ].join(' ')}
    >
      {children}
    </span>
  )
}

export default Badge
