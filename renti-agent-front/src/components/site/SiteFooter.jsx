import { Link } from 'react-router-dom'

import { BrandMark } from './SiteHeader.jsx'
import { useAuthStore } from '../../store/authStore.js'

/**
 * 站点页脚：极简单区块——品牌 + 快捷链接 + 免责声明一行带过。
 */
function SiteFooter() {
  const authed = useAuthStore((state) => state.status) === 'authenticated'

  return (
    <footer className="border-t border-white/[0.06]">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="max-w-sm">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-7 w-7" />
            <span className="font-display text-sm font-semibold text-ink-900">Renti Agent</span>
          </div>
          <p className="mt-3 text-xs leading-5 text-ink-400">
            用地图圈定与 AI 需求理解，把租房决策讲清楚的智能找房工作台。
          </p>
        </div>
        <nav className="flex items-center gap-6 text-sm" aria-label="页脚导航">
          <Link to="/cities" className="text-ink-500 transition hover:text-ink-900">
            城市工作台
          </Link>
          <Link to="/workspace" className="text-ink-500 transition hover:text-ink-900">
            我的工作台
          </Link>
          {!authed && (
            <>
              <Link to="/login" className="text-ink-500 transition hover:text-ink-900">
                登录
              </Link>
              <Link to="/register" className="text-ink-500 transition hover:text-ink-900">
                注册
              </Link>
            </>
          )}
        </nav>
      </div>
      <div className="border-t border-white/[0.04]">
        <p className="mx-auto max-w-7xl px-4 py-4 text-xs leading-5 text-ink-300 sm:px-6">
          © {new Date().getFullYear()} Renti Agent · 房源信息来源于公开渠道，仅供参考，不保证实时性、真实性与完整性，
          实际信息以房源方及线下核实为准。如需管理自持房源，请使用「导入房源」功能。
        </p>
      </div>
    </footer>
  )
}

export default SiteFooter
