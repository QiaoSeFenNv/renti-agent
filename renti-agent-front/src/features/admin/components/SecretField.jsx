import { useState } from 'react'

/**
 * 密钥输入框：默认用掩码展示（如 sk-G0****r5VU），点击「显示」可查看原文。
 *
 * @param {object} props
 * @param {string} props.label
 * @param {string} props.value
 * @param {(value: string) => void} props.onChange
 * @param {boolean} [props.configured] 服务端是否已保存密钥
 * @param {boolean} [props.clearChecked] 「清除已保存密钥」勾选态（传入才显示）
 * @param {(checked: boolean) => void} [props.onClearChange]
 * @param {string} [props.maskedValue] 外部掩码值（如后端返回的 keyMasked），优先使用
 */
function SecretField({ label, value, onChange, configured, clearChecked, onClearChange, placeholder, maskedValue }) {
  const [visible, setVisible] = useState(false)

  // 默认显示掩码（外部传入的 maskedValue 优先，否则自动从 value 生成）
  const displayValue = (() => {
    if (visible) return value
    if (maskedValue) return maskedValue
    if (value && String(value).length > 8) {
      const clean = String(value)
      return clean.substring(0, 4) + '****' + clean.substring(clean.length - 4)
    }
    return value
  })()

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="block text-sm font-medium text-ink-700">{label}</span>
        {configured !== undefined && (
          <span className={['text-xs', configured ? 'text-track' : 'text-ink-400'].join(' ')}>
            {configured ? '已配置' : '未配置'}
          </span>
        )}
      </div>
      <div className="relative">
        <input
          type="text"
          className="h-[var(--field-h)] w-full rounded-[var(--radius-field)] border-2 border-abyss bg-hull px-3.5 pr-16 font-mono text-[length:var(--field-fs)] text-ink-900 transition placeholder:font-sans placeholder:text-ink-400 focus:border-track focus:shadow-fresnel"
          placeholder={placeholder ?? '留空保留已保存的密钥'}
          value={displayValue}
          onChange={(event) => onChange(event.target.value)}
          autoComplete="new-password"
          aria-label={label}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="absolute inset-y-0 right-0 flex items-center px-3 text-xs font-medium text-ink-400 hover:text-ink-700"
          aria-label={visible ? '隐藏密钥' : '显示密钥'}
        >
          {visible ? '隐藏' : '显示'}
        </button>
      </div>
      {onClearChange && (
        <label className="mt-1.5 flex items-center gap-2 text-xs text-ink-500">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-coral"
            checked={Boolean(clearChecked)}
            onChange={(event) => {
              if (event.target.checked) onChange('')
              onClearChange(event.target.checked)
            }}
          />
          清除已保存的密钥
        </label>
      )}
    </div>
  )
}

export default SecretField
