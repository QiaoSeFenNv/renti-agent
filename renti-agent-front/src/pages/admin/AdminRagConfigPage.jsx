import { useState } from 'react'

import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { SelectField, TextField } from '../../components/ui/Input.jsx'
import { LoadingBlock } from '../../components/ui/Feedback.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import SecretField from '../../features/admin/components/SecretField.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { read } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

const SECRET_FIELDS = [
  { key: 'jinaApiKey', clearKey: 'clearJinaApiKey', configuredKey: 'jinaApiKeyConfigured', label: 'Jina API Key' },
  { key: 'embeddingApiKey', clearKey: 'clearEmbeddingApiKey', configuredKey: 'embeddingApiKeyConfigured', label: '通用嵌入 API Key' },
  { key: 'deepseekApiKey', clearKey: 'clearDeepseekApiKey', configuredKey: 'deepseekApiKeyConfigured', label: 'DeepSeek API Key' },
  { key: 'rerankApiKey', clearKey: 'clearRerankApiKey', configuredKey: 'rerankApiKeyConfigured', label: '重排序 API Key' },
]

/**
 * RAG 配置：向量化工具（嵌入 Provider + 各服务密钥）+ 检索策略 + 重排序。
 * Qdrant 连接字段在「向量库」页维护，本页只保留检索侧配置。
 */
function AdminRagConfigPage() {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getRagConfig(), [])
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const [flash, showFlash] = useFlash()

  const config = data ?? {}

  // 首次数据到达后初始化 draft
  if (!loading && !error && data && draft === null) {
    setDraft({
      embeddingProvider: read(config, 'embeddingProvider', 'auto'),
      localEmbeddingDimensions: read(config, 'localEmbeddingDimensions', 384),
      jinaUrl: read(config, 'jinaUrl', 'https://api.jina.ai/v1'),
      jinaModel: read(config, 'jinaModel', 'jina-embeddings-v3'),
      embeddingBaseUrl: read(config, 'embeddingBaseUrl', ''),
      embeddingModel: read(config, 'embeddingModel', ''),
      deepseekBaseUrl: read(config, 'deepseekBaseUrl', ''),
      deepseekEmbeddingModel: read(config, 'deepseekEmbeddingModel', ''),
      mqeEnabled: Boolean(read(config, 'mqeEnabled')),
      mqeQueryCount: read(config, 'mqeQueryCount', 3),
      hydeEnabled: Boolean(read(config, 'hydeEnabled')),
      candidatePoolMultiplier: read(config, 'candidatePoolMultiplier', 4),
      queryExpansionProvider: read(config, 'queryExpansionProvider', 'llm'),
      llmRerankEnabled: Boolean(read(config, 'llmRerankEnabled')),
      llmRerankTopN: read(config, 'llmRerankTopN', 12),
      rerankUrl: read(config, 'rerankUrl', ''),
      rerankModel: read(config, 'rerankModel', 'jina-reranker-m0'),
      embeddingChainOrder: read(config, 'embeddingChainOrder', 'jina,openai'),
      embeddingProviders: read(config, 'embeddingProviders') ?? [],
      rerankProviders: read(config, 'rerankProviders') ?? [],
      jinaApiKey: read(config, 'jinaApiKey', ''),
      clearJinaApiKey: false,
      embeddingApiKey: read(config, 'embeddingApiKey', ''),
      clearEmbeddingApiKey: false,
      deepseekApiKey: read(config, 'deepseekApiKey', ''),
      clearDeepseekApiKey: false,
      rerankApiKey: read(config, 'rerankApiKey', ''),
      clearRerankApiKey: false,
    })
  }

  const setField = (key, value) => setDraft((prev) => ({ ...prev, [key]: value }))

  const setProv = (listKey, index, key, value) =>
    setDraft((prev) => {
      const list = [...(prev[listKey] || [])]
      list[index] = { ...list[index], [key]: value }
      return { ...prev, [listKey]: list }
    })
  const addProv = (listKey, item) => setDraft((prev) => ({ ...prev, [listKey]: [...(prev[listKey] || []), item] }))
  const removeProv = (listKey, index) =>
    setDraft((prev) => ({ ...prev, [listKey]: (prev[listKey] || []).filter((_, i) => i !== index) }))
  const moveProv = (listKey, index, dir) =>
    setDraft((prev) => {
      const next = [...(prev[listKey] || [])]
      const target = index + dir
      if (target < 0 || target >= next.length) return prev
      ;[next[index], next[target]] = [next[target], next[index]]
      return { ...prev, [listKey]: next }
    })

  const doSave = async (payload, msg) => {
    setSaving(true)
    setSaveError(null)
    try {
      await adminService.updateRagConfig({
        ...payload,
        localEmbeddingDimensions: Number(draft.localEmbeddingDimensions) || 384,
        mqeQueryCount: Number(draft.mqeQueryCount) || 3,
        candidatePoolMultiplier: Number(draft.candidatePoolMultiplier) || 4,
        llmRerankTopN: Number(draft.llmRerankTopN) || 12,
      })
      showFlash(msg)
      SECRET_FIELDS.forEach(({ key, clearKey }) => {
        setField(key, '')
        setField(clearKey, false)
      })
      reload()
      setDraft(null) // 重新从配置初始化，回显已保存的密钥值
    } catch (err) {
      setSaveError(err)
    } finally {
      setSaving(false)
    }
  }

  /** 只保存「向量化工具」模块自己的字段 */
  const handleSaveEmbedding = () => doSave({
    embeddingProviders: draft.embeddingProviders,
    jinaUrl: draft.jinaUrl,
    jinaModel: draft.jinaModel,
    jinaApiKey: draft.jinaApiKey,
    clearJinaApiKey: draft.clearJinaApiKey,
    embeddingBaseUrl: draft.embeddingBaseUrl,
    embeddingModel: draft.embeddingModel,
    embeddingApiKey: draft.embeddingApiKey,
    clearEmbeddingApiKey: draft.clearEmbeddingApiKey,
    embeddingChainOrder: draft.embeddingChainOrder,
  }, '向量化配置已保存')

  /** 只保存「检索与重排序」模块自己的字段 */
  const handleSaveRerank = () => doSave({
    mqeEnabled: draft.mqeEnabled,
    mqeQueryCount: draft.mqeQueryCount,
    hydeEnabled: draft.hydeEnabled,
    candidatePoolMultiplier: draft.candidatePoolMultiplier,
    queryExpansionProvider: draft.queryExpansionProvider,
    llmRerankEnabled: draft.llmRerankEnabled,
    llmRerankTopN: draft.llmRerankTopN,
    rerankProviders: draft.rerankProviders,
  }, '检索与重排序配置已保存')

  const inputCls = 'h-9 w-full rounded-xl border-0 bg-black/30 px-3 text-sm ring-1 ring-inset ring-white/10 focus:ring-2 focus:ring-brand-500/80'

  return (
    <div className="space-y-6 animate-fade-up">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">RAG 配置</h1>
        <p className="mt-1 text-sm text-ink-400">向量化工具与检索重排序配置</p>
      </div>

      <SuccessBar message={flash} />
      {saveError && <ErrorBar error={saveError} />}
      {error && <ErrorBar error={error} onRetry={reload} />}
      {loading && <LoadingBlock text="正在加载 RAG 配置…" className="py-10" />}

      {draft && (
        <>
          {/* 向量化工具 */}
          <Card>
            <CardHeader
              title="向量化工具"
              description={`链式降级：Jina → OpenAI 兼容 · 当前生效：${read(config, 'effectiveEmbeddingProvider') ?? '—'}`}
              actions={<Button size="sm" loading={saving} onClick={handleSaveEmbedding}>保存配置</Button>}
            />
            <CardBody className="space-y-5">
              <div className="space-y-4">
                {(draft.embeddingProviders || []).map((prov, index, arr) => (
                  <div key={index} className="rounded-xl bg-ink-50 p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <p className="text-sm font-medium text-ink-700">
                        <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-brand-gradient text-[11px] font-bold text-white">{index + 1}</span>
                        {prov.model || '嵌入渠道'}
                      </p>
                      <div className="flex gap-1">
                        <button type="button" disabled={index === 0} onClick={() => moveProv('embeddingProviders', index, -1)} className="rounded-md px-2 py-1 text-xs text-ink-400 transition hover:bg-white/[0.06] hover:text-ink-700 disabled:opacity-30" aria-label="上移">↑</button>
                        <button type="button" disabled={index === arr.length - 1} onClick={() => moveProv('embeddingProviders', index, 1)} className="rounded-md px-2 py-1 text-xs text-ink-400 transition hover:bg-white/[0.06] hover:text-ink-700 disabled:opacity-30" aria-label="下移">↓</button>
                        <button type="button" onClick={() => removeProv('embeddingProviders', index)} className="rounded-md px-2 py-1 text-xs text-rose-700 transition hover:bg-rose-500/10" aria-label="删除">删除</button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                      <SelectField label="类型" value={prov.kind || 'openai'} onChange={(e) => setProv('embeddingProviders', index, 'kind', e.target.value)}>
                        <option value="jina">jina</option>
                        <option value="openai">openai 兼容</option>
                      </SelectField>
                      <TextField label="URL" value={prov.url || ''} onChange={(e) => setProv('embeddingProviders', index, 'url', e.target.value)} placeholder="https://…" />
                      <TextField label="模型" value={prov.model || ''} onChange={(e) => setProv('embeddingProviders', index, 'model', e.target.value)} />
                      <SecretField label="API Key" value={prov.apiKey || ''} onChange={(v) => setProv('embeddingProviders', index, 'apiKey', v)} />
                    </div>
                  </div>
                ))}
                <Button size="sm" variant="secondary" onClick={() => addProv('embeddingProviders', { kind: 'openai', url: '', apiKey: '', model: '' })}>+ 添加嵌入渠道</Button>
              </div>
            </CardBody>
          </Card>

          {/* 检索与重排序 */}
          <Card>
            <CardHeader
              title="检索与重排序"
              description="MQE / HyDE / 候选池，以及重排序渠道列表"
              actions={<Button size="sm" loading={saving} onClick={handleSaveRerank}>保存配置</Button>}
            />
            <CardBody className="space-y-5">
              <div className="rounded-xl bg-ink-50 p-4">
                <p className="mb-3 text-sm font-medium text-ink-700">扩展检索策略</p>
                <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                  <label className="flex items-center gap-2 text-sm text-ink-700">
                    <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={draft.mqeEnabled} onChange={(e) => setField('mqeEnabled', e.target.checked)} />
                    MQE 多查询扩展
                  </label>
                  <label className="block w-32">
                    <span className="mb-1 block text-xs font-medium text-ink-500">MQE 查询数</span>
                    <input type="number" min="1" max="8" className={inputCls} value={draft.mqeQueryCount} onChange={(e) => setField('mqeQueryCount', e.target.value)} />
                  </label>
                  <label className="flex items-center gap-2 text-sm text-ink-700">
                    <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={draft.hydeEnabled} onChange={(e) => setField('hydeEnabled', e.target.checked)} />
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

              <div className="space-y-3">
                <div className="flex flex-wrap items-end gap-6">
                  <label className="flex items-center gap-2 text-sm text-ink-700">
                    <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={draft.llmRerankEnabled} onChange={(e) => setField('llmRerankEnabled', e.target.checked)} />
                    LLM 复排（开关）
                  </label>
                  <label className="block w-40">
                    <span className="mb-1 block text-xs font-medium text-ink-500">复排 TopN</span>
                    <input type="number" min="3" max="30" className={inputCls} value={draft.llmRerankTopN} onChange={(e) => setField('llmRerankTopN', e.target.value)} />
                  </label>
                </div>
                {(draft.rerankProviders || []).map((prov, index, arr) => (
                  <div key={index} className="rounded-xl bg-ink-50 p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-sm font-medium text-ink-700">{prov.model || '重排渠道'}</p>
                      <div className="flex gap-1">
                        <button type="button" disabled={index === 0} onClick={() => moveProv('rerankProviders', index, -1)} className="rounded-md px-2 py-1 text-xs text-ink-400 transition hover:bg-white/[0.06] hover:text-ink-700 disabled:opacity-30" aria-label="上移">↑</button>
                        <button type="button" disabled={index === arr.length - 1} onClick={() => moveProv('rerankProviders', index, 1)} className="rounded-md px-2 py-1 text-xs text-ink-400 transition hover:bg-white/[0.06] hover:text-ink-700 disabled:opacity-30" aria-label="下移">↓</button>
                        <button type="button" onClick={() => removeProv('rerankProviders', index)} className="rounded-md px-2 py-1 text-xs text-rose-700 transition hover:bg-rose-500/10" aria-label="删除">删除</button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <TextField label="URL" value={prov.url || ''} onChange={(e) => setProv('rerankProviders', index, 'url', e.target.value)} placeholder="https://…" />
                      <TextField label="模型" value={prov.model || ''} onChange={(e) => setProv('rerankProviders', index, 'model', e.target.value)} placeholder="rerank-2.5" />
                      <SecretField label="API Key" value={prov.apiKey || ''} onChange={(v) => setProv('rerankProviders', index, 'apiKey', v)} />
                    </div>
                  </div>
                ))}
                <Button size="sm" variant="secondary" onClick={() => addProv('rerankProviders', { url: '', apiKey: '', model: '' })}>+ 添加重排渠道</Button>
              </div>
            </CardBody>
          </Card>
        </>
      )}
    </div>
  )
}

export default AdminRagConfigPage
