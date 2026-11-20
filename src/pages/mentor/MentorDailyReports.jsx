import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { useApp } from '../../context/AppContext';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { MentorQueue } from './MentorQueue';
import { MentorRejectModal } from './MentorRejectModal';
import { buildStudentNameMap, listMentorReports, listMentorStudents } from '../../services/mentorService';
import { approveDailyReport, normalizeStatus, rejectDailyReport } from '../../services/supabaseService';

const PENDING = ['PENDING', 'PENDING_APPROVAL', 'SUBMITTED', 'UNDER_REVIEW'];

const fmtDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
};

/**
 * Mentor → Daily Reports.
 *
 * One decision covers the whole day: the report only becomes approvable once
 * the 5 PM slot exists, which the student's page enforces. Approving here
 * writes `daily_reports.status` only; hours are credited by attendance, not by
 * a report, so nothing is double-counted.
 */
export function MentorDailyReports() {
  const { state } = useApp();
  const mentorId = state.currentUser?.id;

  const [rows, setRows] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [rejectTarget, setRejectTarget] = useState(null);

  const load = useCallback(async () => {
    if (!mentorId) return;
    setLoading(true);
    setError('');
    try {
      const [reportRows, studentRows] = await Promise.all([
        listMentorReports(mentorId),
        listMentorStudents(mentorId)
      ]);
      setRows(reportRows);
      setStudents(studentRows);
    } catch (loadError) {
      console.error('[mentor] reports load failed', loadError);
      setError(loadError.message || 'Could not load daily reports.');
    } finally {
      setLoading(false);
    }
  }, [mentorId]);

  useEffect(() => { load(); }, [load]);

  const nameOf = useMemo(() => buildStudentNameMap(students), [students]);
  const pending = useMemo(
    () => rows.filter((row) => PENDING.includes(normalizeStatus(row.status))),
    [rows]
  );

  const approve = async (row) => {
    setBusy(row.id);
    try {
      await approveDailyReport(row.id);
      toast.success('Daily report approved.');
      await load();
    } catch (actionError) {
      console.error('[mentor] report approve failed', actionError);
      toast.error(actionError.message || 'Could not approve that report.');
    } finally {
      setBusy('');
    }
  };

  const reject = async (row, reason) => {
    setBusy(row.id);
    try {
      await rejectDailyReport(row.id, reason);
      toast.success('Report returned for revision.');
      setRejectTarget(null);
      await load();
    } catch (actionError) {
      console.error('[mentor] report reject failed', actionError);
      toast.error(actionError.message || 'Could not return that report.');
    } finally {
      setBusy('');
    }
  };

  const columns = [
    { key: 'student', label: 'Student', render: (row) => nameOf.get(row.userId) || 'Student' },
    { key: 'date', label: 'Date', render: (row) => fmtDate(row.reportDate) },
    { key: 'summary', label: 'Accomplishments', render: (row) => String(row.accomplishments || '-').slice(0, 90) },
    { key: 'status', label: 'Status', render: (row) => <Badge color="yellow">{row.status}</Badge> }
  ];

  return (
    <>
      <MentorQueue
        title="Daily Reports"
        subtitle="One approval covers the whole day. A report becomes final only once the 5 PM update exists."
        panelTitle="Ready to approve"
        pendingCount={pending.length}
        loading={loading}
        error={error}
        rows={pending}
        columns={columns}
        filterText={(row) => `${nameOf.get(row.userId) || ''} ${row.accomplishments || ''} ${row.reportDate || ''}`}
        emptyTitle="Nothing waiting"
        emptyMessage="No daily reports are waiting for a decision."
        onRefresh={load}
        actions={(row) => (
          <div className="mentor-row-actions">
            <Button size="sm" disabled={busy === row.id} onClick={() => approve(row)}>
              Approve
            </Button>
            <Button size="sm" variant="outline" disabled={busy === row.id} onClick={() => setRejectTarget(row)}>
              Return
            </Button>
          </div>
        )}
      />

      <MentorRejectModal
        open={Boolean(rejectTarget)}
        busy={Boolean(busy)}
        title="Return report for revision"
        onClose={() => setRejectTarget(null)}
        onConfirm={(reason) => reject(rejectTarget, reason)}
      />
    </>
  );
}

export default MentorDailyReports;
