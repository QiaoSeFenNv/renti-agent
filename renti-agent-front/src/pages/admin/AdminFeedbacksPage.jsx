import { useState } from 'react'

import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Modal from '../../components/ui/Modal.jsx'
import DataTable from '../../features/admin/components/DataTable.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { extractItems, formatTime, read, truncate } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/**
 * 用户反馈管理：查看全部反馈、逐条/一键标已读（侧边栏红点依据）、删除。
 */
function AdminFeedbacksPage() {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getFeedbacks(), [])
  const [flash, showFlash] = useFlash()
  const [actionError, setActionError] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [markAllBusy, setMarkAllBusy] = useState(false)

  const feedbacks = extractItems(data)
  const unreadCount = Number(read(data, 'unreadCount', 0)) || 0

  const runAction = async (action, successMessage) => {
    setActionError(null)
    try {
      await action()
      showFlash(successMessage)
      reload()
      // 通知侧边栏红点刷新
      window.dispatchEvent(new Event('renti:feedback-read-change'))
    } catch (err) {
      setActionError(err)
    }
  }

  const handleDelete = async () => {
    setDeleteBusy(true)
    try {
      await adminService.deleteFeedback(read(deleting, 'id'))
      showFlash('反馈已删除')
      reload()
    } catch (err) {
      setActionError(err)
    } finally {
      setDeleting(null)
      setDeleteBusy(false)
    }
  }

  const columns = [
    {
      key: 'user',
      label: '用户',
      render: (row) => (
        <span className="font-medium text-ink-900">
          {read(row, 'userNickname') ?? `用户 #${read(row, 'userId')}`}
        </span>
      ),
    },
    {
      key: 'content',
      label: '反馈内容',
      render: (row) => (
        <span className="text-ink-500" title={read(row, 'content')}>
          {truncate(read(row, 'content'), 60)}
        </span>
      ),
    },
    {
      key: 'status',
      label: '状态',
      render: (row) =>
        read(row, 'isRead') ? <Badge tone="neutral">已读</Badge> : <Badge tone="warning">未读</Badge>,
    },
    {
      key: 'createdAt',
      label: '提交时间',
      render: (row) => formatTime(read(row, 'createdAt')),
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      render: (row) => (
        <span className="space-x-3 whitespace-nowrap">
          {!read(row, 'isRead') && (
            <button
              type="button"
              className="text-xs font-medium text-brand-300 hover:text-brand-200"
              onClick={() => runAction(() => adminService.markFeedbackRead(read(row, 'id')), '已标记为已读')}
            >
              标为已读
            </button>
          )}
          <button
            type="button"
            className="text-xs font-medium text-rose-700 hover:text-rose-700"
            onClick={() => setDeleting(row)}
          >
            删除
          </button>
        </span>
      ),
    },
  ]

  return (
    <div className="space-y-4 animate-fade-up">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-xl uppercase tracking-wide">用户反馈</h1>
          <p className="mt-1 text-sm text-ink-400">用户通过头像菜单提交的意见反馈</p>
        </div>
        {unreadCount > 0 && (
          <Button
            size="sm"
            loading={markAllBusy}
            onClick={async () => {
              setMarkAllBusy(true)
              await runAction(() => adminService.markAllFeedbackRead(), '全部已标为已读')
              setMarkAllBusy(false)
            }}
          >
            全部标为已读 ({unreadCount})
          </Button>
        )}
      </div>

      <SuccessBar message={flash} />
      {error && <ErrorBar error={error} onRetry={reload} />}
      {actionError && <ErrorBar error={actionError} />}

      <DataTable
        columns={columns}
        rows={feedbacks}
        loading={loading}
        rowKey={(row) => read(row, 'id')}
        emptyText="暂无反馈"
      />

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="确认删除反馈"
        size="sm"
        footer={(
          <>
            <Button variant="secondary" size="sm" onClick={() => setDeleting(null)}>
              取消
            </Button>
            <Button variant="danger" size="sm" loading={deleteBusy} onClick={handleDelete}>
              确认删除
            </Button>
          </>
        )}
      >
        <p className="text-sm leading-6 text-ink-600">确定删除该条反馈吗？此操作不可恢复。</p>
      </Modal>
    </div>
  )
}

export default AdminFeedbacksPage
