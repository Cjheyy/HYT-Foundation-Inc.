import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { useApp } from '../../context/AppContext';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { MentorQueue } from './MentorQueue';
import { MentorRejectModal } from './MentorRejectModal';
import { buildStudentNameMap, listMentorAbsences, listMentorStudents } from '../../services/mentorService';
import { normalizeStatus, reviewAbsenceRequest } from '../../services/supabaseService';

const CLOSED = ['ACCEPTED', 'REJECTED', 'NOTED'];

const fmtDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
};

/**
 * Mentor → Absence Reports.
 *
 * Accepting moves the student's projected end date out by one working day (the
 * schedule is recomputed client-side from the accepted days); rejecting leaves
 * the day as expected and requires a reason the student can read.
 */
export function MentorAbsenceReports() {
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
      const [absenceRows, studentRows] = await Promise.all([
        listMentorAbsences(mentorId),
        listMentorStudents(mentorId)
      ]);
      setRows(absenceRows);
      setStudents(studentRows);
    } catch (loadError) {
      console.error('[mentor] absences load failed', loadError);
      setError(loadError.message || 'Could not load absence reports.');
    } finally {
      setLoading(false);
    }
  }, [mentorId]);

  useEffect(() => { load(); }, [load]);

  const nameOf = useMemo(() => buildStudentNameMap(students), [students]);
  const pending = useMemo(
    () => rows.filter((row) => !CLOSED.includes(normalizeStatus(row.status))),
    [rows]
  );

  const decide = async (row, decision, note = '') => {
    setBusy(row.id);
    try {
      await reviewAbsenceRequest({ requestId: row.id, decision, adminNote: note });
      toast.success(decision === 'Accepted' ? 'Absence accepted.' : 'Absence rejected.');
      setRejectTarget(null);
      await load();
    } catch (actionError) {
      console.error('[mentor] absence decision failed', actionError);
      toast.error(actionError.message || 'Could not save that decision.');
    } finally {
      setBusy('');
    }
  };

  const columns = [
    { key: 'student', label: 'Student', render: (row) => nameOf.get(row.userId) || 'Student' },
    { key: 'date', label: 'Date', render: (row) => fmtDate(row.absenceDate) },
    { key: 'reason', label: 'Reason', render: (row) => String(row.reason || '-').slice(0, 90) },
    { key: 'status', label: 'Status', render: (row) => <Badge color="yellow">{row.status}</Badge> }
  ];

  return (
    <>
      <MentorQueue
        title="Absence Reports"
        subtitle="Accept an absence and the student's projected end date moves out by one working day. Reject it and the day stays as expected, with a reason they can read."
        panelTitle="Waiting for a decision"
        pendingCount={pending.length}
        loading={loading}
        error={error}
        rows={pending}
        columns={columns}
        filterText={(row) => `${nameOf.get(row.userId) || ''} ${row.reason || ''} ${row.absenceDate || ''}`}
        emptyTitle="Nothing waiting"
        emptyMessage="No absence reports are waiting for a decision."
        onRefresh={load}
        actions={(row) => (
          <div className="mentor-row-actions">
            <Button size="sm" disabled={busy === row.id} onClick={() => decide(row, 'Accepted')}>
              Accept
            </Button>
            <Button size="sm" variant="outline" disabled={busy === row.id} onClick={() => setRejectTarget(row)}>
              Reject
            </Button>
          </div>
        )}
      />

      <MentorRejectModal
        open={Boolean(rejectTarget)}
        busy={Boolean(busy)}
        title="Reject absence report"
        onClose={() => setRejectTarget(null)}
        onConfirm={async (reason) => decide(rejectTarget, 'Rejected', reason)}
      />
    </>
  );
}

export default MentorAbsenceReports;
