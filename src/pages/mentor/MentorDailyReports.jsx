import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { useApp } from '../../context/AppContext';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { MentorQueue } from './MentorQueue';
import { MentorRejectModal } from './MentorRejectModal';
import { buildStudentNameMap, listMentorReports, listMentorStudents } from '../../services/mentorService';
import { approveDailyReport, normalizeStatus, rejectDailyReport } from '../../services/supabaseService';
import {
  ENTRY_FIELDS,
  REPORT_SLOTS,
  dayHasSummary,
  daySlots,
  rowDay,
  rowUserId
} from '../../utils/dailyReportSlots';
import { formatDate } from '../../utils/helpers';

const PENDING = ['PENDING', 'PENDING_APPROVAL', 'SUBMITTED', 'UNDER_REVIEW'];

/**
 * How a day reads to the mentor, in one word.
 *
 * A day is only reviewable once its 5 PM filing exists - before that there is
 * nothing final to approve, and the student may still be filling it in. The
 * four states below are the whole vocabulary; anything else falls back to the
 * raw column value so an unexpected status is visible rather than swallowed.
 */
const dayState = (row) => {
  const status = normalizeStatus(row.status);
  if (status === 'APPROVED') return { label: 'Approved', tone: 'green' };
  if (status === 'REJECTED' || status === 'RETURNED') return { label: 'Needs revision', tone: 'red' };
  if (!dayHasSummary(row)) return { label: 'No 5 PM report', tone: 'gray' };
  return { label: 'Awaiting approval', tone: 'yellow' };
};

/**
 * Mentor → Daily Reports.
 *
 * The student files three updates a day (11:00, 15:00, 17:00) and all three
 * land in ONE `daily_reports` row. This screen therefore decides on a DAY, not
 * on a filing: one approval covers every slot, and there is no way to approve
 * the 11:00 update separately and leave the 17:00 one pending.
 *
 * The 5 PM filing is what makes a day reviewable. Until it exists the day is
 * still listed - the mentor can see the shape of it - but it cannot be
 * approved, because approving half a day would be signing off a document that
 * is still being written.
 *
 * Only the mentor's OWN students are listed: `listMentorReports` resolves the
 * ids through `users.mentor_id`, so a report can never reach an unrelated
 * mentor.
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
  const [viewing, setViewing] = useState(null);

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

  const studentById = useMemo(() => {
    const map = new Map();
    (students || []).forEach((student) => map.set(student.id, student));
    return map;
  }, [students]);

  /**
   * The day is reviewable when it has its 5 PM filing and has not been decided
   * yet. `dayHasSummary` reads the slot map, so an empty 5 PM form (opened but
   * never filled) does not count.
   */
  const reviewable = useMemo(
    () => rows.filter((row) => dayHasSummary(row) && PENDING.includes(normalizeStatus(row.status))),
    [rows]
  );

  const approve = async (row) => {
    if (!dayHasSummary(row)) {
      toast.error('The 5 PM report is missing, so this day cannot be approved yet.');
      return;
    }
    setBusy(row.id);
    try {
      await approveDailyReport(row.id);
      toast.success('Daily report approved - all three updates are covered.');
      setViewing(null);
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
      setViewing(null);
      await load();
    } catch (actionError) {
      console.error('[mentor] report reject failed', actionError);
      toast.error(actionError.message || 'Could not return that report.');
    } finally {
      setBusy('');
    }
  };

  /** How many of the three slots carry content, and how many are gone. */
  const slotCounts = (row) => {
    const slots = daySlots(row);
    const submitted = slots.filter((slot) => slot.status === 'submitted').length;
    const missed = slots.filter((slot) => slot.status === 'missed').length;
    return { slots, submitted, missed };
  };

  const columns = [
    {
      key: 'student',
      label: 'Student',
      render: (row) => (
        <div className="mentor-student-cell">
          <span className="mentor-student-name">{nameOf.get(rowUserId(row)) || 'Student'}</span>
          <span className="mentor-student-meta">
            {studentById.get(rowUserId(row))?.course
              || studentById.get(rowUserId(row))?.accountType
              || 'OJT/Intern'}
          </span>
        </div>
      )
    },
    { key: 'date', label: 'Date', render: (row) => formatDate(rowDay(row)) },
    {
      key: 'filed',
      label: 'Submitted',
      render: (row) => {
        const { submitted } = slotCounts(row);
        return <span className="mentor-slot-count">{submitted} / 3</span>;
      }
    },
    {
      key: 'missed',
      label: 'Missed',
      render: (row) => {
        const { missed } = slotCounts(row);
        return missed > 0
          ? <span className="mentor-slot-count is-missed">{missed}</span>
          : <span className="muted-cell">0</span>;
      }
    },
    {
      key: 'status',
      label: 'Status',
      render: (row) => {
        const state = dayState(row);
        return <Badge color={state.tone}>{state.label}</Badge>;
      }
    }
  ];

  const renderDay = (row) => {
    const { slots } = slotCounts(row);
    return (
      <div className="mentor-day-grid">
        {REPORT_SLOTS.map((definition) => {
          const slot = slots.find((item) => item.key === definition.key);
          const entry = slot?.entry;
          return (
            <div key={definition.key} className={`mentor-day-cell is-${slot?.status || 'upcoming'}`}>
              <div className="mentor-day-cell-head">
                <strong>{definition.label}</strong>
                <span className={`mentor-day-tag is-${slot?.status || 'upcoming'}`}>
                  {slot?.status === 'submitted' ? 'Submitted'
                    : slot?.status === 'missed' ? 'Missed'
                      : slot?.status === 'open' ? 'Open now' : 'Not yet open'}
                </span>
              </div>
              {entry ? (
                ENTRY_FIELDS.map((field) => (
                  <div key={field.key} className="mentor-day-line">
                    <span className="mentor-day-field">{field.label}</span>
                    <p>{entry[field.key] || '-'}</p>
                  </div>
                ))
              ) : (
                <p className="mentor-day-line muted-cell">
                  {slot?.status === 'missed'
                    ? 'Not submitted - the window has closed.'
                    : 'Nothing submitted.'}
                </p>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const viewingRow = viewing;
  const viewingState = viewingRow ? dayState(viewingRow) : null;
  const viewingDecided = viewingState && ['Approved', 'Needs revision'].includes(viewingState.label);
  const viewingNote = String(viewingRow?.adminNote || viewingRow?.admin_note || '').trim();

  return (
    <>
      <MentorQueue
        title="Daily Reports"
        subtitle="One approval covers the whole day. A day becomes reviewable only once its 5 PM update exists."
        panelTitle="Ready to approve"
        pendingCount={reviewable.length}
        loading={loading}
        error={error}
        rows={reviewable}
        columns={columns}
        filterText={(row) => `${nameOf.get(rowUserId(row)) || ''} ${rowDay(row)} ${row.status || ''}`}
        emptyTitle="Nothing waiting"
        emptyMessage="No daily reports are waiting for a decision."
        onRefresh={load}
        actions={(row) => (
          <div className="mentor-row-actions">
            <Button size="sm" variant="outline" onClick={() => setViewing(row)}>
              View
            </Button>
            <Button size="sm" disabled={busy === row.id} onClick={() => approve(row)}>
              Approve
            </Button>
            <Button size="sm" variant="outline" disabled={busy === row.id} onClick={() => setRejectTarget(row)}>
              Return
            </Button>
          </div>
        )}
      />

      <Modal
        isOpen={Boolean(viewingRow)}
        onClose={() => setViewing(null)}
        title="Consolidated daily report"
        size="lg"
      >
        {viewingRow && (
          <div className="mentor-report-review">
            <div className="mentor-report-review-meta">
              <div>
                <span className="mentor-report-review-label">Student</span>
                <strong>{nameOf.get(rowUserId(viewingRow)) || 'Student'}</strong>
              </div>
              <div>
                <span className="mentor-report-review-label">Date</span>
                <strong>{formatDate(rowDay(viewingRow))}</strong>
              </div>
              <div>
                <span className="mentor-report-review-label">Filed</span>
                <strong>{slotCounts(viewingRow).submitted} of 3</strong>
              </div>
              <div>
                <span className="mentor-report-review-label">Status</span>
                <Badge color={viewingState.tone}>{viewingState.label}</Badge>
              </div>
            </div>

            {viewingNote && (
              <p className="mentor-report-review-note">
                <strong>Previous feedback:</strong> {viewingNote}
              </p>
            )}

            {renderDay(viewingRow)}

            {!dayHasSummary(viewingRow) && (
              <p className="mentor-report-review-warning">
                The 5 PM report is missing. This day cannot be approved until the
                student files it - nothing is marked as submitted on their behalf.
              </p>
            )}

            {viewingDecided ? (
              <p className="mentor-report-review-decided">
                This day has already been decided ({viewingState.label}).
              </p>
            ) : (
              <div className="mentor-report-review-actions">
                <Button variant="outline" onClick={() => setViewing(null)}>Close</Button>
                <Button
                  variant="danger"
                  disabled={busy === viewingRow.id}
                  onClick={() => { setViewing(null); setRejectTarget(viewingRow); }}
                >
                  Request revision
                </Button>
                <Button
                  disabled={busy === viewingRow.id || !dayHasSummary(viewingRow)}
                  onClick={() => approve(viewingRow)}
                >
                  Approve the day
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>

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
