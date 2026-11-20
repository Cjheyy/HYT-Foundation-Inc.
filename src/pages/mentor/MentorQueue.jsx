import { useMemo, useState } from 'react';
import { Card } from '../../components/Card';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Loading } from '../../components/Loading';
import './MentorDashboard.css';

/**
 * Shared table shell for the mentor modules.
 *
 * Each module is its own route with its own data and its own actions; this is
 * only the presentation (heading, pending badge, filter, table, empty state)
 * so seven screens do not drift into seven different table styles.  Nothing
 * here fetches or decides - the page passes rows, columns and handlers.
 */
export function MentorQueue({
  title,
  subtitle,
  panelTitle,
  pendingCount,
  // Not every module counts "pending" work - Certificates counts what was
  // issued and OJT Posts counts postings.  The defaults keep the approval
  // queues exactly as they were.
  countLabel = 'pending',
  countTone,
  loading,
  error,
  rows,
  columns,
  filterText,
  emptyTitle,
  emptyMessage,
  actions,
  extraControls,
  onRefresh
}) {
  const [filter, setFilter] = useState('');

  const visible = useMemo(() => {
    const term = filter.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((row) => String(filterText(row) || '').toLowerCase().includes(term));
  }, [rows, filter, filterText]);

  return (
    <div className="mentor-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{title}</h1>
          <p className="page-subtitle">{subtitle}</p>
        </div>
      </div>

      <Card className="mentor-panel">
        <div className="mentor-panel-header">
          <h2 className="mentor-panel-title">{panelTitle}</h2>
          <Badge color={countTone || (pendingCount > 0 ? 'yellow' : 'green')}>
            {pendingCount} {countLabel}
          </Badge>
        </div>

        <div className="mentor-filters">
          <input
            className="form-input"
            placeholder="Filter by student, status, or date..."
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            aria-label="Filter rows"
          />
          {onRefresh ? (
            <Button variant="outline" size="sm" onClick={onRefresh}>Refresh</Button>
          ) : <div />}
          {extraControls || <div />}
        </div>

        {error ? (
          <p className="mentor-error" role="alert">{error}</p>
        ) : loading ? (
          <Loading />
        ) : visible.length === 0 ? (
          <EmptyState icon="check" title={emptyTitle} message={emptyMessage} />
        ) : (
          <div className="mentor-table-wrap">
            <table className="mentor-table">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column.key} scope="col">{column.label}</th>
                  ))}
                  {actions ? <th scope="col">Action</th> : null}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.id}>
                    {columns.map((column) => (
                      <td key={column.key}>{column.render(row)}</td>
                    ))}
                    {actions ? <td>{actions(row)}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export default MentorQueue;
