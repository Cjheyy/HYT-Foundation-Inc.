import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { useApp } from '../../context/AppContext';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { MentorQueue } from './MentorQueue';
import { MentorRejectModal } from './MentorRejectModal';
import { buildStudentNameMap, listMentorOtRequests, listMentorStudents } from '../../services/mentorService';
import { approveOtRequest, normalizeStatus, rejectOtRequest } from '../../services/supabaseService';

const fmtDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
};

/**
 * Mentor → OT / Extension Approvals.
 *
 * Approving credits the requested hours through the existing trigger, so this
 * screen deliberately does not touch `users.rendered_hours` itself.
 */
export function MentorOtApprovals() {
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
      const [otRows, studentRows] = await Promise.all([
        listMentorOtRequests(mentorId),
        listMentorStudents(mentorId)
      ]);
      setRows(otRows);
      setStudents(studentRows);
    } catch (loadError) {
      console.error('[mentor] OT load failed', loadError);
      setError(loadError.message || 'Could not load OT requests.');
    } finally {
      setLoading(false);
    }
  }, [mentorId]);

  useEffect(() => { load(); }, [load]);

  const nameOf = useMemo(() => buildStudentNameMap(students), [students]);
  const pending = useMemo(
    () => rows.filter((row) => normalizeStatus(row.status) === 'PENDING'),
    [rows]
  );

  const approve = async (row) => {
    setBusy(row.id);
    try {
      await approveOtRequest(row.id);
      toast.success('OT request approved.');
      await load();
    } catch (actionError) {
      console.error('[mentor] OT approve failed', actionError);
      toast.error(actionError.message || 'Could not approve that request.');
    } finally {
      setBusy('');
    }
  };

  const reject = async (row, reason) => {
    setBusy(row.id);
    try {
      await rejectOtRequest(row.id, reason);
      toast.success('OT request rejected.');
      setRejectTarget(null);
      await load();
    } catch (actionError) {
      console.error('[mentor] OT reject failed', actionError);
      toast.error(actionError.message || 'Could not reject that request.');
    } finally {
      setBusy('');
    }
  };

  const columns = [
    { key: 'student', label: 'Student', render: (row) => nameOf.get(row.userId) || 'Student' },
    { key: 'date', label: 'Date', render: (row) => fmtDate(row.createdAt) },
    { key: 'hours', label: 'Hours', render: (row) => row.requestedHours ?? '-' },
    { key: 'reason', label: 'Reason', render: (row) => String(row.reason || '-').slice(0, 80) },
    { key: 'status', label: 'Status', render: (row) => <Badge color="yellow">{row.status}</Badge> }
  ];

  return (
    <>
      <MentorQueue
        title="OT / Extension Approvals"
        subtitle="Review and approve overtime or extension requests filed by your assigned students."
        panelTitle="Pending OT Requests"
        pendingCount={pending.length}
        loading={loading}
        error={error}
        rows={pending}
        columns={columns}
        filterText={(row) => `${nameOf.get(row.userId) || ''} ${row.reason || ''}`}
        emptyTitle="All caught up"
        emptyMessage="No pending OT requests to review."
        onRefresh={load}
        actions={(row) => (
          <div className="mentor-row-actions">
            <Button size="sm" disabled={busy === row.id} onClick={() => approve(row)}>
              Approve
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
        title="Reject OT request"
        onClose={() => setRejectTarget(null)}
        onConfirm={(reason) => reject(rejectTarget, reason)}
      />
    </>
  );
}

export default MentorOtApprovals;
