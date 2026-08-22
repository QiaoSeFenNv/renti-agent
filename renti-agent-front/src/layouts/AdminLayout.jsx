import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'

import { useAdminAuthStore } from '../store/adminAuthStore.js'
import { adminService } from '../services/adminService.js'

function NavIcon({ d }) {
  return (
    <svg
      className="h-4 w-4 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  )
}

/** 分组导航配置（隐喻：数据接入=浮标 / 检索引擎=赛道 / 观测=驾驶舱 / 平台=港务） */
const NAV_GROUPS = [
  {
    label: '概览',
    items: [
      { to: '/admin', end: true, label: '控制台总览', icon: 'M3 13h8V3H3v10zm10 8h8V11h-8v10zM3 21h8v-6H3v6zm10-18v6h8V3h-8z' },
    ],
  },
  {
    label: '数据接入',
    items: [
      { to: '/admin/ingestion', label: '采集中心', icon: 'M4 13h4l2 3h4l2-3h4M4 13l2-7h12l2 7M4 13v5a1 1 0 001 1h14a1 1 0 001-1v-5' },
      { to: '/admin/listings', label: '房源管理', icon: 'M3 11l9-7 9 7M5 10v9a1 1 0 001 1h4v-6h4v6h4a1 1 0 001-1v-9' },
      { to: '/admin/imported-listings', label: '用户导入房源', icon: 'M16 19v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1m18 0v-1a4 4 0 00-3-3.87M13 7a3 3 0 11-6 0 3 3 0 016 0zm3-2.87a3 3 0 010 5.74' },
    ],
  },
  {
    label: '检索引擎',
    items: [
      { to: '/admin/pipeline', label: '检索链路', icon: 'M3 17l6-6 4 4 8-8m0 0h-5m5 0v5' },
      { to: '/admin/vector-store', label: '向量库 Qdrant', icon: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zm0 9v9m0-9L4 7.5M12 12l8-4.5' },
      { to: '/admin/graph-store', label: '图谱 Neo4j', icon: 'M6 18a2 2 0 100-4 2 2 0 000 4zm12-8a2 2 0 100-4 2 2 0 000 4zm0 10a2 2 0 100-4 2 2 0 000 4zM7.5 14.5l9-6m-9 7l9 2' },
      { to: '/admin/redis-cluster', label: 'Redis 集群', icon: 'M4 4h16a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V6a2 2 0 012-2zm1 3v8h14V7H5zm2 2h4v4H7V9zm6 0h4v2h-4V9zm0 4h4v2h-4v-2z' },
    ],
  },
  {
    label: '接口提供商',
    items: [
      { to: '/admin/providers', label: '接口提供商', icon: 'M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M1 14h6m2-6h6m2 8h6' },
    ],
  },
  {
    label: '观测',
    items: [
      { to: '/admin/audits', label: '检索审计', icon: 'M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z' },
      { to: '/admin/traces', label: 'Agent 追踪', icon: 'M6 19a2 2 0 100-4 2 2 0 000 4zm12-10a2 2 0 100-4 2 2 0 000 4zM6 15V9a4 4 0 014-4h4m4 4v6a4 4 0 01-4 4h-1' },
      { to: '/admin/logs', label: '系统日志', icon: 'M8 3h6l5 5v12a1 1 0 01-1 1H8a2 2 0 01-2-2V5a2 2 0 012-2zm6 0v5h5M9 13h6M9 17h4' },
    ],
  },
  {
    label: '平台',
    items: [
      { to: '/admin/users', label: '用户管理', icon: 'M16 19v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1m18 0v-1a4 4 0 00-3-3.87M13 7a3 3 0 11-6 0 3 3 0 016 0zm3-2.87a3 3 0 010 5.74' },
      { to: '/admin/notifications', label: '公告通知', icon: 'M15 17H9m6 0h4l-1.4-2.33a2 2 0 01-.3-1.07V11a5.3 5.3 0 10-10.6 0v2.6a2 2 0 01-.3 1.07L5 17h4m6 0a3 3 0 11-6 0' },
      { to: '/admin/feedbacks', label: '用户反馈', icon: 'M8 10h.01M12 10h.01M16 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0zM7 13h10v4a1 1 0 01-1 1H8a1 1 0 01-1-1v-4z' },
      { to: '/admin/platform-config', label: '平台配置', icon: 'M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.2l2-1.6-2-3.4-2.4 1a7.4 7.4 0 00-2-1.2L14.5 2h-5l-.4 2.6a7.4 7.4 0 00-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 000 2.4l-2 1.6 2 3.4 2.4-1a7.4 7.4 0 002 1.2l.4 2.6h5l.4-2.6a7.4 7.4 0 002-1.2l2.4 1 2-3.4-2-1.6a7.4 7.4 0 00.1-1.2z' },
      { to: '/admin/settings', label: '账号与安全', icon: 'M19 11H5a1 1 0 00-1 1v8a1 1 0 001 1h14a1 1 0 001-1v-8a1 1 0 00-1-1zM7 11V7a5 5 0 0110 0v4' },
    ],
  },
]

/** 路由 -> 面包屑标题映射 */
const TITLES = NAV_GROUPS.flatMap((group) => group.items).reduce((acc, item) => {
  acc[item.to] = item.label
  return acc
}, {})

function SidebarContent({ onNavigate }) {
  const admin = useAdminAuthStore((state) => state.admin)
  const logout = useAdminAuthStore((state) => state.logout)
  const navigate = useNavigate()
  // 未读反馈数：进后台拉一次，反馈页操作后通过事件通知刷新
  const [feedbackUnread, setFeedbackUnread] = useState(0)

  useEffect(() => {
    let cancelled = false
    adminService.getFeedbackUnreadCount()
      .then((data) => { if (!cancelled) setFeedbackUnread(Number(data?.unreadCount) || 0) })
      .catch(() => { /* 静默：红点失败不阻塞后台 */ })
    const onFeedbackRead = () => {
      adminService.getFeedbackUnreadCount()
        .then((data) => setFeedbackUnread(Number(data?.unreadCount) || 0))
        .catch(() => {})
    }
    window.addEventListener('renti:feedback-read-change', onFeedbackRead)
    return () => {
      cancelled = true
      window.removeEventListener('renti:feedback-read-change', onFeedbackRead)
    }
  }, [])

  const handleLogout = async () => {
    await logout()
    navigate('/admin/login')
  }

  return (
    <div className="flex h-full flex-col">
      {/* Logo：棋盘格检棋旗 + Anton 字标 */}
      <div className="flex items-center gap-2.5 px-5 py-5">
        <span className="cel-ink flex h-9 w-9 shrink-0 items-center justify-center bg-mid font-display text-lg leading-none text-foam shadow-ink" aria-hidden="true">R</span>
        <div className="min-w-0">
          <p className="font-display text-base uppercase leading-none tracking-wide text-foam">Renti</p>
          <p className="font-mono text-[10px] uppercase tracking-widest text-track">Admin Console</p>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-4 scrollbar-thin" aria-label="管理导航">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="mt-5 first:mt-1">
            <p className="px-2 pb-1.5 font-mono text-[11px] font-semibold uppercase tracking-widest text-crest/70">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      [
                        // 激活项 = 左侧赛道绿竖线 + 浪尖青文字 + 淡蓝底
                        'relative flex h-10 items-center gap-2.5 px-2.5 text-[13px] transition-colors',
                        isActive ? 'bg-abyss/50 font-medium text-crest' : 'text-crest/60 hover:bg-abyss/30 hover:text-foam',
                      ].join(' ')
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <span className="absolute left-0 top-1/2 h-6 w-1.5 -translate-y-1/2 bg-track" aria-hidden="true" />
                        )}
                        <NavIcon d={item.icon} />
                        <span>{item.label}</span>
                        {/* 用户反馈菜单项：未读数角标 */}
                        {item.to === '/admin/feedbacks' && feedbackUnread > 0 && (
                          <span
                            className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-coral px-1 font-mono text-[10px] font-bold leading-none text-hull"
                            title={`${feedbackUnread} 条未读反馈`}
                          >
                            {feedbackUnread > 99 ? '99+' : feedbackUnread}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t-2 border-abyss px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foam">
              {admin?.username ?? admin?.displayName ?? admin?.email ?? '管理员'}
            </p>
            <p className="text-[11px] text-crest/60">已登录</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="cel-ink shrink-0 bg-abyss px-3 py-1.5 text-xs text-foam transition hover:bg-mid"
          >
            退出
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * 管理后台骨架：左侧 248px 墨黑「船壳」侧边栏 + 右侧内容区。
 * 顶栏上方一条黄昏天空带 + 太阳，下方面包屑用赛道线串联。
 * 后台纯暗色（黄昏竞速），无亮/暗切换。
 */
function AdminLayout() {
  const location = useLocation()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  const pageTitle = TITLES[location.pathname] ?? '控制台总览'

  useEffect(() => {
    setDrawerOpen(false)
  }, [location.pathname])

  return (
    <div data-ui="admin" className="flex min-h-screen bg-hull">
      {/* 桌面侧边栏：墨黑船壳 + 深海蓝描边分隔 */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] border-r-2 border-abyss bg-hull lg:block">
        <SidebarContent />
      </aside>

      {/* 移动端抽屉 */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="管理导航">
          <div className="absolute inset-0 bg-black/70" onClick={() => setDrawerOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[248px] border-r-2 border-abyss bg-hull">
            <SidebarContent onNavigate={() => setDrawerOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-[248px]">
        {/* 顶栏：天空带 + 太阳 / 面包屑赛道 */}
        <header className="sticky top-0 z-20">
          <div className="flex h-12 items-center justify-between gap-3 border-b-2 border-abyss bg-hull px-4 sm:px-6">
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="打开导航"
                className="cel-ink bg-abyss p-1.5 text-foam hover:bg-mid lg:hidden"
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              {/* 面包屑赛道线 */}
              <span className="hidden text-crest/60 sm:inline">管理后台</span>
              <span className="hidden h-0.5 w-5 bg-track sm:inline" aria-hidden="true" />
              <span className="font-medium text-foam">{pageTitle}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setRefreshKey((key) => key + 1)}
                aria-label="刷新当前页数据"
                className="cel-ink flex items-center gap-1.5 bg-abyss px-2.5 py-1.5 text-xs text-foam transition hover:bg-mid"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 4v6h6M20 20v-6h-6M20 9a8 8 0 00-14.5-3M4 15a8 8 0 0014.5 3" />
                </svg>
                刷新
              </button>
            </div>
          </div>
        </header>

        {/* key 变化触发子页面整体重挂载，实现「刷新」 */}
        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6" key={refreshKey}>
          <Outlet />
        </main>
      </div>
    </div>
  )
}

export default AdminLayout
