import { EmptyState, LoadingBlock } from '../../../components/ui/Feedback.jsx'

/**
 * 统一数据表：赛璐璐面板、深海蓝表头 + 泡沫白字、墨线分隔、行 hover 浪尖青淡染。
 *
 * @param {object} props
 * @param {Array<{key: string, label: string, className?: string, align?: 'left'|'right'|'center', render?: (row, index) => any}>} props.columns
 * @param {Array<object>} props.rows
 * @param {(row: object, index: number) => any} [props.rowKey]
 * @param {(row: object) => void} [props.onRowClick]
 * @param {boolean} [props.loading]
 * @param {string} [props.emptyText]
 */
function DataTable({ columns, rows = [], rowKey, onRowClick, loading = false, emptyText = '暂无数据', footer }) {
  const alignCls = (align) =>
    align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'

  return (
    <div className="overflow-hidden bg-surface text-ink-700 shadow-card ring-[length:var(--hairline)] ring-ink-200/70 cel-card">
      <div className="overflow-x-auto scrollbar-thin">
        <table className="min-w-full divide-y divide-hull text-sm">
          <thead className="bg-hull">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={[
                    'whitespace-nowrap px-4 py-4 font-mono text-xs font-semibold uppercase tracking-wide text-foam',
                    alignCls(col.align),
                    col.className ?? '',
                  ].join(' ')}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-hull/40">
            {!loading &&
              rows.map((row, index) => (
                <tr
                  key={rowKey ? rowKey(row, index) : index}
                  className={[
                    'transition-colors',
                    onRowClick ? 'cursor-pointer hover:bg-crest/15' : 'hover:bg-crest/10',
                  ].join(' ')}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={[
                        'px-4 py-4 align-middle text-ink-700',
                        alignCls(col.align),
                        col.className ?? '',
                      ].join(' ')}
                    >
                      {col.render ? col.render(row, index) : row[col.key] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {loading && <LoadingBlock className="py-12" />}
      {!loading && rows.length === 0 && <EmptyState title={emptyText} className="py-12" />}
      {footer}
    </div>
  )
}

export default DataTable
