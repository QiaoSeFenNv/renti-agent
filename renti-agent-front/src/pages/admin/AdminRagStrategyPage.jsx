import { useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { LoadingBlock } from '../../components/ui/Feedback.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { read } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/**
 * RAG 策略：检索链路的「赛道调校」旋钮（扩展检索 + 复排）。
 * 嵌入 / 重排渠道已迁往「接口提供商」页，本页只保留策略开关与参数。
 */

const inputCls = 'h-9 w-full border-2 border-abyss bg-hull px-3 text-sm text-ink-900 focus:border-track focus:shadow-fresnel'

function AdminRagStrategyPage() {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getRagConfig(), [])
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const [flash, showFlash] = useFlash()

  const config = data ?? {}

  if (!loading && !error && data && draft === null) {
    setDraft({
      mqeEnabled: Boolean(read(config, 'mqeEnabled')),
      mqeQueryCount: read(config, 'mqeQueryCount', 3),
      hydeEnabled: Boolean(read(config, 'hydeEnabled')),
      candidatePoolMultiplier: read(config, 'candidatePoolMultiplier', 4),
      queryExpansionProvider: read(config, 'queryExpansionProvider', 'llm'),
      llmRerankEnabled: Boolean(read(config, 'llmRerankEnabled')),
      llmRerankTopN: read(config, 'llmRerankTopN', 12),
    })
  }

  const setField = (key, value) => setDraft((prev) => ({ ...prev, [key]: value }))

  const handleSave = async () => {
    setSaving(true); setSaveError(null)
    try {
      await adminService.updateRagConfig({
        mqeEnabled: draft.mqeEnabled,
        mqeQueryCount: Number(draft.mqeQueryCount) || 3,
        hydeEnabled: draft.hydeEnabled,
        candidatePoolMultiplier: Number(draft.candidatePoolMultiplier) || 4,
        queryExpansionProvider: draft.queryExpansionProvider,
        llmRerankEnabled: draft.llmRerankEnabled,
        llmRerankTopN: Number(draft.llmRerankTopN) || 12,
      })
      showFlash('检索策略已保存'); setDraft(null); reload()
    } catch (e) { setSaveError(e) } finally { setSaving(false) }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">RAG 策略</h1>
        <p className="mt-1 text-sm text-crest/70">赛道调校：扩展检索与复排开关</p>
      </div>

      <SuccessBar message={flash} />
      {saveError && <ErrorBar error={saveError} />}
      {error && <ErrorBar error={error} onRetry={reload} />}
      {loading && <LoadingBlock text="航行中…" />}

      {draft && (
        <Card>
          <CardHeader
            title="检索与重排序"
            description="MQE / HyDE / 候选池，以及 LLM 复排开关"
            actions={<Button size="sm" loading={saving} onClick={handleSave}>保存配置</Button>}
          />
          <CardBody className="space-y-6">
            <div>
              <p className="mb-3 text-sm font-medium text-ink-700">扩展检索策略</p>
              <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                <label className="flex items-center gap-2 text-sm text-ink-700">
                  <input type="checkbox" className="h-4 w-4 accent-track" checked={draft.mqeEnabled} onChange={(e) => setField('mqeEnabled', e.target.checked)} />
                  MQE 多查询扩展
                </label>
                <label className="block w-32">
                  <span className="mb-1 block text-xs font-medium text-ink-500">候选查询数</span>
                  <input type="number" min="1" max="8" className={inputCls} value={draft.mqeQueryCount} onChange={(e) => setField('mqeQueryCount', e.target.value)} />
                </label>
                <label className="flex items-center gap-2 text-sm text-ink-700">
                  <input type="checkbox" className="h-4 w-4 accent-track" checked={draft.hydeEnabled} onChange={(e) => setField('hydeEnabled', e.target.checked)} />
                  HyDE 假设文档
                </label>
                <label className="block w-32">
                  <span className="mb-1 block text-xs font-medium text-ink-500">候选池倍率</span>
                  <input type="number" min="1" max="10" className={inputCls} value={draft.candidatePoolMultiplier} onChange={(e) => setField('candidatePoolMultiplier', e.target.value)} />
                </label>
                <label className="block w-40">
                  <span className="mb-1 block text-xs font-medium text-ink-500">扩展生成方式</span>
                  <select className={inputCls} value={draft.queryExpansionProvider} onChange={(e) => setField('queryExpansionProvider', e.target.value)}>
                    <option value="llm">llm（大模型生成）</option>
                  </select>
                </label>
              </div>
            </div>

            <div className="border-t-2 border-hull pt-5">
              <p className="mb-3 text-sm font-medium text-ink-700">LLM 复排</p>
              <div className="flex flex-wrap items-end gap-6">
                <label className="flex items-center gap-2 text-sm text-ink-700">
                  <input type="checkbox" className="h-4 w-4 accent-track" checked={draft.llmRerankEnabled} onChange={(e) => setField('llmRerankEnabled', e.target.checked)} />
                  LLM 复排（开关）
                </label>
                <label className="block w-40">
                  <span className="mb-1 block text-xs font-medium text-ink-500">复排 TopN</span>
                  <input type="number" min="3" max="30" className={inputCls} value={draft.llmRerankTopN} onChange={(e) => setField('llmRerankTopN', e.target.value)} />
                </label>
              </div>
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  )
}

export default AdminRagStrategyPage
