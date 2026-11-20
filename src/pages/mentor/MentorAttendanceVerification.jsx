import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { EmptyState } from '../../components/EmptyState';
import { Loading } from '../../components/Loading';
import { buildStudentNameMap, listMentorAttendance, listMentorStudents } from '../../services/mentorService';
import { approveAttendance, normalizeStatus, rejectAttendance } from '../../services/supabaseService';
import './MentorDashboard.css';

/**
 * Mentor → Attendance Verification.
 *
 * Same two-stage flow the admin screen runs (clock-in request, then clock-out
 * request) but scoped: the list is built from the mentor's own students, and
 * the RPC behind Accept re-checks that the student belongs to this mentor.
 */
const PENDING = ['PENDING_CLOCK_IN', 'PENDING_CLOCK_OUT', 'PENDING_OUT', 'PENDING_APPROVAL', 'PENDING_REVIEW', 'PENDING'];

const stageLabel = (status) => {
  const value = normalizeStatus(status);
  if (value === 'PENDING_CLOCK_IN') return 'Clock-in request';
  if (value === 'PENDING_CLOCK_OUT' || value === 'PENDING_OUT') return 'Clock-out request';
  return 'Awaiting review';
};

const fmt = (value) => {
  if (!value) return 'Not started';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

export function MentorAttendanceVerification() {
  const { state } = useApp();
  const mentorId = state.currentUser?.id;

  const [rows, setRows] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState('');
  const [rejectTarget, setRejectTarget] = useState(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    if (!mentorId) return;
    setLoading(true);
    setError('');
    try {
      const [attendanceRows, studentRows] = await Promise.all([
        listMentorAttendance(mentorId),
        listMentorStudents(mentorId)
      ]);
      setRows(attendanceRows);
      setStudents(studentRows);
    } catch (loadError) {
      console.error('[mentor] attendance load failed', loadError);
      setError(loadError.message || 'Could not load attendance requests.');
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

  const visible = useMemo(() => {
    const term = filter.trim().toLowerCase();
    if (!term) return pending;
    return pending.filter((row) => `${nameOf.get(row.userId) || ''} ${row.status}`.toLowerCase().includes(term));
  }, [pending, filter, nameOf]);

  const accept = async (row) => {
    setBusy(row.id);
    try {
      await approveAttendance(row.id);
      toast.success('Attendance approved.');
      await load();
    } catch (actionError) {
      console.error('[mentor] attendance approve failed', actionError);
      toast.error(actionError.message || 'Could not approve this request.');
    } finally {
      setBusy('');
    }
  };

  const confirmReject = async () => {
    if (!rejectTarget) return;
    if (note.trim().length < 10) {
      toast.error('Please give a reason of at least 10 characters.');
      return;
    }
    setBusy(rejectTarget.id);
    try {
      await rejectAttendance(rejectTarget.id, null, note.trim());
      toast.success('Request rejected.');
      setRejectTarget(null);
      setNote('');
      await load();
    } catch (actionError) {
      console.error('[mentor] attendance reject failed', actionError);
      toast.error(actionError.message || 'Could not reject this request.');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="mentor-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Attendance Verification</h1>
          <p className="page-subtitle">
            Pending clock-in requests start the timer only after approval. Clock-out requests keep the frozen duration.
          </p>
        </div>
      </div>

      <Card className="mentor-panel">
        <div className="mentor-panel-header">
          <h2 className="mentor-panel-title">Pending Attendance Requests</h2>
          <Badge color={pending.length > 0 ? 'yellow' : 'green'}>{pending.length} pending</Badge>
        </div>

        <div className="mentor-filters">
          <input
            className="form-input"
            placeholder="Filter by student, status, or date..."
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            aria-label="Filter attendance requests"
          />
          <Button variant="outline" size="sm" onClick={load}>Refresh</Button>
          <div />
        </div>

        {error ? (
          <p className="mentor-error" role="alert">{error}</p>
        ) : loading ? (
          <Loading />
        ) : visible.length === 0 ? (
          <EmptyState icon="check" title="Nothing waiting" message="No attendance requests are waiting for a decision." />
        ) : (
          <div className="mentor-table-wrap">
            <table className="mentor-table">
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Stage</th>
                  <th scope="col">Date</th>
                  <th scope="col">Time in</th>
                  <th scope="col">Frozen end</th>
                  <th scope="col">Location</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.id}>
                    <td>{nameOf.get(row.userId) || 'Student'}</td>
                    <td><Badge color="blue">{stageLabel(row.status)}</Badge></td>
                    <td>{fmt(row.createdAt)}</td>
                    <td>{row.timeIn ? fmt(row.timeIn) : 'Not started'}</td>
                    <td>{row.pendingEndTime ? fmt(row.pendingEndTime) : '-:-'}</td>
                    <td>{row.officeName || row.location || '-'}</td>
                    <td>
                      <div className="mentor-row-actions">
                        <Button size="sm" disabled={busy === row.id} onClick={() => accept(row)}>
                          {busy === row.id ? 'Working...' : 'Accept'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy === row.id}
                          onClick={() => { setRejectTarget(row); setNote(''); }}
                        >
                          Reject
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal isOpen={Boolean(rejectTarget)} onClose={() => setRejectTarget(null)} title="Reject attendance request">
        <p className="mentor-muted" style={{ marginBottom: 12 }}>
          The student sees this note. It must be at least 10 characters.
        </p>
        <textarea
          className="form-input"
          rows={4}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          aria-label="Rejection reason"
          style={{ width: '100%', resize: 'vertical' }}
        />
        <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
          <Button variant="outline" onClick={() => setRejectTarget(null)}>Cancel</Button>
          <Button onClick={confirmReject} disabled={note.trim().length < 10}>Reject</Button>
        </div>
      </Modal>
    </div>
  );
}

export default MentorAttendanceVerification;
