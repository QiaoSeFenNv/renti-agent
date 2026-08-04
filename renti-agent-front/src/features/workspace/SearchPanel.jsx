import Button from '../../components/ui/Button.jsx'

/** 搜索命令条：普通查询（PG 直查，零 LLM）+ Agent 深度搜索（LLM）；导入模式下退化为本地筛选输入 */
function SearchPanel({
  value,
  onChange,
  onAgentSearch,
  onKeywordSearch,
  loading = false,
  isImportMode = false,
  city = '',
}) {
  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (!isImportMode && !loading) onAgentSearch()
    }
  }

  return (
    <div>
      <label htmlFor="workspace-query" className="sr-only">
        {isImportMode ? '筛选导入房源' : '输入租房需求'}
      </label>
      <textarea
        id="workspace-query"
        rows={2}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={
          isImportMode
            ? '输入关键词筛选已导入的房源（标题 / 位置）'
            : `例如：${city || '上海'}人民广场附近预算 6000 以内的一居室`
        }
        className="w-full resize-none rounded-xl border-0 bg-black/30 px-3.5 py-2.5 font-mono text-sm leading-6 text-ink-900 ring-1 ring-inset ring-white/10 transition duration-200 placeholder:font-sans placeholder:text-ink-300 focus:bg-black/45 focus:shadow-glow focus:ring-2 focus:ring-brand-500/80"
      />
      {isImportMode ? (
        <p className="mt-1.5 text-xs leading-5 text-ink-400">
          自有房源模式下不查询平台房源库，输入即筛选本地导入列表。
        </p>
      ) : (
        <div className="mt-2.5">
          <div className="grid grid-cols-2 gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={false}
              disabled={loading}
              onClick={onKeywordSearch}
              title="关键字直接查询数据库：快、不调用 AI、不消耗额度"
            >
              <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2 9a7 7 0 1 1 12.45 4.4l3.07 3.08a.75.75 0 1 1-1.06 1.06l-3.07-3.07A7 7 0 0 1 2 9Z"
                  clipRule="evenodd"
                />
              </svg>
              普通查询
            </Button>
            <Button
              size="sm"
              className="!bg-[linear-gradient(135deg,#1678c2_0%,#0f9aa8_100%)] hover:!brightness-105"
              loading={loading}
              disabled={loading}
              onClick={onAgentSearch}
              title="AI 理解完整需求，结合地图参考点分析推荐；消耗 AI 额度"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 8.715 18 9.75l-.259-1.035a3.375 3.375 0 0 0-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 0 0 2.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 0 0 2.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 0 0-2.456 2.456Z"
                />
              </svg>
              智能查询
            </Button>
          </div>
          <p className="mt-1.5 text-xs leading-5 text-ink-400">
            普通查询：关键字直查数据库，快、免 AI 额度；智能查询：AI 理解需求并结合地图参考点分析推荐（耗额度）。留空即展示最新采集房源。
          </p>
        </div>
      )}
    </div>
  )
}

export default SearchPanel
