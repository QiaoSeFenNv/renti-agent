/**
 * 内联提示条：错误红条（可带重试）与成功绿条（配合 useFlash 使用）。
 * 硬边纯色填充 + 墨线描边，方角。
 */

export function ErrorBar({ error, onRetry, className = '' }) {
  if (!error) return null
  const message = typeof error === 'string' ? error : error?.message || '请求失败，请稍后重试'
  return (
    <div
      className={[
        'cel-ink flex items-center justify-between gap-3 bg-coral px-4 py-2.5 text-sm text-foam',
        className,
      ].join(' ')}
      role="alert"
    >
      <span className="min-w-0 break-all">{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="cel-ink shrink-0 bg-hull/20 px-3 py-1 text-xs font-medium text-foam transition hover:bg-hull/40"
        >
          重试
        </button>
      )}
    </div>
  )
}

export function SuccessBar({ message, className = '' }) {
  if (!message) return null
  return (
    <div
      className={[
        'animate-fade-in cel-ink bg-track px-4 py-2.5 text-sm text-hull',
        className,
      ].join(' ')}
      role="status"
    >
      {message}
    </div>
  )
}
