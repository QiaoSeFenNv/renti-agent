/** @type {import('tailwindcss').Config} */

/*
 * Renti Agent 主题化设计系统 —— 「无限海洋上的赛璐璐竞速」后台主题。
 *
 * 十色调色板（唯一允许的颜色，禁止新增）：
 *   墨黑 #0B1021 / 深海蓝 #0E2F5E / 中蓝 #1576C6 / 浪尖青 #43D6FF / 赛道绿 #41FF7D
 *   泡沫白 #EEF4FF / 太阳黄 #FFD23D / 珊瑚红 #FF5A4D / 黄昏紫 #7B4DFF / 黄昏橙 #FF8A3D
 *
 * 新 token（hull/abyss/mid/crest/track/foam/sun/coral/duskviolet/duskorange）为固定十六进制，
 * 供后台页面直接使用；`bg-foam/50` 等透明度修饰由 Tailwind 3.4 编译为 rgb() 处理。
 *
 * 旧 token（brand/ink/surface/emerald/amber/rose/sky）继续读 CSS 变量，
 * 前台（:root / [data-theme='light']）保持原样，后台（[data-ui='admin']）在 index.css 里
 * 重映射到十色，让存量页面的 bg-ink-50 / text-ink-900 等组合无需大面积改动即可跟随主题。
 */
const withOpacity = (name) => `rgb(var(${name}) / <alpha-value>)`

export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // ── 十色调色板（赛璐璐竞速，直接十六进制）─────────────────────
        hull: '#0B1021',
        abyss: '#0E2F5E',
        mid: '#1576C6',
        crest: '#43D6FF',
        track: '#41FF7D',
        foam: '#EEF4FF',
        sun: '#FFD23D',
        coral: '#FF5A4D',
        duskviolet: '#7B4DFF',
        duskorange: '#FF8A3D',
        // 白色 = 泡沫白，黑色 = 墨黑（让 text-white / bg-black/70 也落回十色）
        white: '#EEF4FF',
        black: '#0B1021',
        // ── 兼容旧 token（读 CSS 变量，后台在 index.css 重映射）─────────
        brand: {
          50: withOpacity('--color-brand-50'),
          100: withOpacity('--color-brand-100'),
          200: withOpacity('--color-brand-200'),
          300: withOpacity('--color-brand-300'),
          400: withOpacity('--color-brand-400'),
          500: withOpacity('--color-brand-500'),
          600: withOpacity('--color-brand-600'),
          700: withOpacity('--color-brand-700'),
          800: withOpacity('--color-brand-800'),
          900: withOpacity('--color-brand-900'),
          950: withOpacity('--color-brand-950'),
        },
        ink: {
          50: withOpacity('--color-ink-50'),
          100: withOpacity('--color-ink-100'),
          200: withOpacity('--color-ink-200'),
          300: withOpacity('--color-ink-300'),
          400: withOpacity('--color-ink-400'),
          500: withOpacity('--color-ink-500'),
          600: withOpacity('--color-ink-600'),
          700: withOpacity('--color-ink-700'),
          800: withOpacity('--color-ink-800'),
          900: withOpacity('--color-ink-900'),
          950: withOpacity('--color-ink-950'),
        },
        surface: {
          DEFAULT: withOpacity('--color-surface'),
          raised: withOpacity('--color-surface-raised'),
          deep: withOpacity('--color-surface-deep'),
        },
        emerald: {
          50: withOpacity('--color-emerald-50'),
          100: withOpacity('--color-emerald-100'),
          200: withOpacity('--color-emerald-200'),
          700: withOpacity('--color-emerald-700'),
          800: withOpacity('--color-emerald-800'),
          900: withOpacity('--color-emerald-900'),
        },
        amber: {
          50: withOpacity('--color-amber-50'),
          100: withOpacity('--color-amber-100'),
          200: withOpacity('--color-amber-200'),
          700: withOpacity('--color-amber-700'),
          800: withOpacity('--color-amber-800'),
          900: withOpacity('--color-amber-900'),
        },
        rose: {
          50: withOpacity('--color-rose-50'),
          100: withOpacity('--color-rose-100'),
          200: withOpacity('--color-rose-200'),
          700: withOpacity('--color-rose-700'),
          800: withOpacity('--color-rose-800'),
          900: withOpacity('--color-rose-900'),
        },
        sky: {
          50: withOpacity('--color-sky-50'),
          100: withOpacity('--color-sky-100'),
          200: withOpacity('--color-sky-200'),
          700: withOpacity('--color-sky-700'),
          800: withOpacity('--color-sky-800'),
          900: withOpacity('--color-sky-900'),
        },
      },
      // 字体经 CSS 变量（--font-sans/display/mono）在 :root 与 [data-ui='admin'] 分别取值，
      // 前台保留 Inter / Space Grotesk，后台切 Anton / system-ui。
      fontFamily: {
        sans: 'var(--font-sans)',
        display: 'var(--font-display)',
        mono: 'var(--font-mono)',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        float: 'var(--shadow-float)',
        // 辉光一律改为块状投影（禁止 blur）
        glow: '4px 4px 0 0 #0B1021',
        'glow-lg': '0 6px 0 -2px #0B1021',
        'glow-cyan': '4px 4px 0 0 #0B1021',
        // 主题专用：块状落影 + 菲涅尔顶边光
        ink: '4px 4px 0 0 #0B1021',
        fresnel: 'inset 0 2px 0 0 #43D6FF',
        'ink-fresnel': 'inset 0 2px 0 0 #43D6FF, 4px 4px 0 0 #0B1021',
      },
      borderRadius: {
        '2xl': '1rem',
        '3xl': '1.5rem',
      },
      backgroundImage: {
        'brand-gradient': 'linear-gradient(135deg, rgb(var(--color-brand-500)) 0%, rgb(var(--color-sky-700)) 100%)',
        'brand-gradient-soft': 'linear-gradient(135deg, rgb(var(--color-brand-500) / 0.16) 0%, rgb(var(--color-sky-700) / 0.10) 100%)',
      },
    },
  },
  plugins: [],
}
