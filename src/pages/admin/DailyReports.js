import { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { Textarea } from '../../components/Textarea';
import { showToast } from '../../utils/notifications';
import { approveDailyReport, rejectDailyReport, normalizeStatus } from '../../services/supabaseService';
import { formatDate } from '../../utils/helpers';
import {
  ENTRY_FIELDS,
  REPORT_SLOTS,
  dayHasSummary,
  daySlots,
  groupReportsByDay,
  rowDay,
  rowUserId
} from '../../utils/dailyReportSlots';
// The `.report-day-flag` pill (complete / "No 5 PM report") is shared with
// the trainee screen and lives in that stylesheet, so it is imported here
// rather than defined a second time and left to drift.
import '../student/DailyReports.css';
import './DailyReports.css';

/**
 * Admin → Daily Reports.
 *
 * A trainee files three updates a day (11:00, 15:00, 17:00) and all three land
 * in ONE row. This screen reads that row back as a single consolidated day, so
 * the administrator never has to open three records to learn where a student
 * stands.
 *
 * The day is the unit of decision, and its state comes from two things: whether
 * the 5 PM filing exists (that is what makes the day final) and what the mentor
 * has done with it. Those give the five states below, in the order they are
 * shown - the ones that still need a human first, the settled ones last.
 *
 *   Awaiting mentor approval  the 5 PM report is in, nobody has decided yet
 *   Needs revision            the mentor returned it and the student has not
 *                             re-filed since
 *   Incomplete                no 5 PM report, so the day is not final
 *   Approved                  the mentor signed the whole day off
 *
 * Approving here is still allowed - an administrator can act as the reviewer -
 * but the normal path is the mentor's, and this screen is the oversight view.
 */
export function AdminDailyReports() {
  const { state, dispatch } = useApp();
  const { dailyReports, users } = state;
  const [selectedReport, setSelectedReport] = useState(null);
  const [remarks, setRemarks] = useState('');

  const days = useMemo(() => groupReportsByDay(dailyReports), [dailyReports]);

  const statusOf = (row) => normalizeStatus(row?.status);

  const awaiting = useMemo(
    () => days.filter((row) => dayHasSummary(row) && !['APPROVED', 'REJECTED', 'RETURNED'].includes(statusOf(row))),
    [days]
  );
  const returned = useMemo(
    () => days.filter((row) => ['REJECTED', 'RETURNED'].includes(statusOf(row))),
    [days]
  );
  const approved = useMemo(
    () => days.filter((row) => statusOf(row) === 'APPROVED'),
    [days]
  );
  const incomplete = useMemo(() => days.filter((row) => !dayHasSummary(row)), [days]);

  const nameOf = (userId) => {
    const person = users.find((item) => item.id === userId);
    return person?.fullName || person?.full_name || person?.email || userId;
  };

  /**
   * The mentor the student is assigned to.
   *
   * Read from `users.mentor_id`, which is the real relationship - the same one
   * the mentor's own queue resolves - rather than from the application or the
   * posting, either of which can change without the assignment changing.
   */
  const mentorOf = (userId) => {
    const student = users.find((item) => item.id === userId);
    const mentorId = student?.mentorId || student?.mentor_id;
    if (!mentorId) return '';
    const mentor = users.find((item) => item.id === mentorId);
    return mentor?.fullName || mentor?.full_name || mentor?.email || 'Mentor';
  };

  // Same normalisation the service uses, so "Approved" / "approved" / "APPROVED"
  // all read the same way here as they do everywhere else.
  const isApproved = (row) => statusOf(row) === 'APPROVED';

  const openReview = (row) => {
    setSelectedReport(row);
    setRemarks('');
  };

  const closeReview = () => {
    setSelectedReport(null);
    setRemarks('');
  };

  const applyStatus = (updated) => {
    if (updated) dispatch({ type: 'UPDATE_DAILY_REPORT', payload: updated });
  };

  const handleApprove = async () => {
    try {
      // The database is the source of truth here, not the local row: the RPC
      // also carries the mentor's note back to the trainee.
      const updated = await approveDailyReport(selectedReport.id, remarks.trim());
      applyStatus(updated);
      showToast('The day was approved.', 'success');
      closeReview();
    } catch (error) {
      showToast(error.message || 'The day could not be approved.', 'error');
    }
  };

  const handleReject = async () => {
    const note = remarks.trim();
    if (note.length < 10) {
      showToast('A reason is required when returning a report (at least 10 characters).', 'warning');
      return;
    }
    try {
      const updated = await rejectDailyReport(selectedReport.id, note);
      applyStatus(updated);
      showToast('The report was returned to the trainee.', 'success');
      closeReview();
    } catch (error) {
      showToast(error.message || 'The report could not be returned.', 'error');
    }
  };

  /**
   * One day, read back whole. Used by both the list card and the review modal,
   * so what the administrator approves cannot drift from what was on the card.
   */
  const renderDay = (row, { compact = false } = {}) => {
    const slots = daySlots(row);
    return (
      <div className={compact ? 'admin-report-day-grid is-compact' : 'admin-report-day-grid'}>
        {REPORT_SLOTS.map((slot) => {
          const filed = slots.find((item) => item.key === slot.key);
          const entry = filed?.entry;
          return (
            <div key={slot.key} className="admin-report-day-cell">
              <span className="admin-report-day-head">
                {slot.label}
                <span className={`admin-report-day-tag is-${filed?.status}`}>
                  {filed?.status === 'submitted' ? 'Submitted'
                    : filed?.status === 'missed' ? 'Missed'
                      : filed?.status === 'open' ? 'Open now' : 'Not yet open'}
                </span>
              </span>
              {entry ? (
                ENTRY_FIELDS.map((field) => (
                  <p key={field.key} className="admin-report-day-line">
                    <span className="admin-report-field">{field.label}:</span>{' '}
                    {entry[field.key] || '-'}
                  </p>
                ))
              ) : (
                <p className="admin-report-day-line muted-cell">Nothing submitted</p>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderDayCard = (row) => {
    const userId = rowUserId(row);
    const day = rowDay(row);
    const complete = dayHasSummary(row);
    const approved = isApproved(row);
    const needsRevision = ['REJECTED', 'RETURNED'].includes(statusOf(row));
    const mentor = mentorOf(userId);

    return (
      <Card key={`${userId}-${day}`} className="admin-report-card">
        <div className="admin-report-card-head">
          <div className="admin-report-card-who">
            <h3 className="admin-report-card-name">{nameOf(userId)}</h3>
            <p className="admin-report-card-date">{formatDate(day)}</p>
            <p className="admin-report-card-mentor">
              {mentor ? `Mentor: ${mentor}` : 'No mentor assigned'}
            </p>
          </div>

          <div className="admin-report-card-actions">
            {approved ? (
              <span className="report-day-flag is-complete">Approved</span>
            ) : needsRevision ? (
              <span className="report-day-flag is-returned">Needs revision</span>
            ) : complete ? (
              <span className="report-day-flag is-pending">Awaiting mentor approval</span>
            ) : (
              <span className="report-day-flag is-partial">No 5 PM report</span>
            )}

            {complete && (
              <Button
                size="sm"
                variant={approved || needsRevision ? 'outline' : 'primary'}
                onClick={() => openReview(row)}
              >
                {approved || needsRevision ? 'View' : 'Review'}
              </Button>
            )}
          </div>
        </div>

        {renderDay(row)}
      </Card>
    );
  };

  const approveDisabled = !dayHasSummary(selectedReport || {});

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Daily Reports</h1>
        <p className="page-subtitle">
          {days.length} day{days.length === 1 ? '' : 's'} filed
          {awaiting.length > 0 ? ` · ${awaiting.length} awaiting approval` : ''}
          {returned.length > 0 ? ` · ${returned.length} needs revision` : ''}
          {incomplete.length > 0 ? ` · ${incomplete.length} incomplete` : ''}
          {approved.length > 0 ? ` · ${approved.length} approved` : ''}
        </p>
      </div>

      {days.length === 0 ? (
        <Card>
          <p className="empty-state-text">No daily reports submitted yet.</p>
        </Card>
      ) : (
        <>
          {awaiting.length > 0 && (
            <section className="admin-report-section">
              <div className="admin-report-section-head">
                <h2 className="admin-report-section-title">Awaiting mentor approval</h2>
                <span className="admin-report-section-count">{awaiting.length}</span>
              </div>
              <p className="admin-report-section-note">
                The 5 PM report is in, so the whole day is final and waiting on the
                assigned mentor. One approval covers all three updates.
              </p>
              <div className="admin-report-section-list">
                {awaiting.map(renderDayCard)}
              </div>
            </section>
          )}

          {returned.length > 0 && (
            <section className="admin-report-section">
              <div className="admin-report-section-head">
                <h2 className="admin-report-section-title">Needs revision</h2>
                <span className="admin-report-section-count">{returned.length}</span>
              </div>
              <p className="admin-report-section-note">
                The mentor returned these days with a note. They stay here until the
                student re-files, at which point they go back for approval.
              </p>
              <div className="admin-report-section-list">
                {returned.map(renderDayCard)}
              </div>
            </section>
          )}

          {incomplete.length > 0 && (
            <section className="admin-report-section">
              <div className="admin-report-section-head">
                <h2 className="admin-report-section-title">Incomplete - no 5 PM report</h2>
                <span className="admin-report-section-count">{incomplete.length}</span>
              </div>
              <p className="admin-report-section-note">
                The trainee filed part of the day but not the 5 PM update, so the
                day is not final and cannot be approved yet.
              </p>
              <div className="admin-report-section-list">
                {incomplete.map(renderDayCard)}
              </div>
            </section>
          )}

          {approved.length > 0 && (
            <section className="admin-report-section">
              <div className="admin-report-section-head">
                <h2 className="admin-report-section-title">Approved</h2>
                <span className="admin-report-section-count">{approved.length}</span>
              </div>
              <p className="admin-report-section-note">
                Signed off by the mentor. Kept here as the record of the day.
              </p>
              <div className="admin-report-section-list">
                {approved.map(renderDayCard)}
              </div>
            </section>
          )}
        </>
      )}

      <Modal
        isOpen={!!selectedReport}
        onClose={closeReview}
        title="Review the day"
        size="lg"
      >
        {selectedReport && (
          <div>
            <div className="admin-review-meta">
              <div><strong>Trainee:</strong> {nameOf(rowUserId(selectedReport))}</div>
              <div><strong>Date:</strong> {formatDate(rowDay(selectedReport))}</div>
              <div>
                <strong>Mentor:</strong>{' '}
                {mentorOf(rowUserId(selectedReport)) || 'Not assigned'}
              </div>
              {String(selectedReport.adminNote || selectedReport.admin_note || '').trim() && (
                <div>
                  <strong>Reviewer's note:</strong>{' '}
                  {String(selectedReport.adminNote || selectedReport.admin_note).trim()}
                </div>
              )}
            </div>

            {/* The whole day, not one slot - this is what "one approval" is
                approving, so it is shown exactly as the list shows it. */}
            {renderDay(selectedReport)}

            {isApproved(selectedReport) ? (
              <p className="admin-review-note">
                This day has already been approved.
              </p>
            ) : ['REJECTED', 'RETURNED'].includes(statusOf(selectedReport)) ? (
              <p className="admin-review-note is-warning">
                This day was returned to the trainee for revision. It becomes
                reviewable again once they re-file the corrected day.
              </p>
            ) : (
              <>
                <Textarea
                  label="Mentor's note (optional)"
                  value={remarks}
                  onChange={(event) => setRemarks(event.target.value)}
                  rows={3}
                  placeholder="Optional feedback for the trainee…"
                />

                {!dayHasSummary(selectedReport) && (
                  <p className="admin-review-note is-warning">
                    The 5 PM report is missing, so this day cannot be approved yet.
                  </p>
                )}

                <div className="admin-review-actions">
                  <Button variant="outline" onClick={closeReview}>Cancel</Button>
                  <Button
                    variant="danger"
                    onClick={handleReject}
                    disabled={approveDisabled}
                  >
                    Return for revision
                  </Button>
                  <Button onClick={handleApprove} disabled={approveDisabled}>
                    Approve the day
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

export default AdminDailyReports;
