import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { MentorQueue } from './MentorQueue';
import { listMentorPostings } from '../../services/mentorService';

const fmtDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
};

const statusColor = (status) => {
  const value = String(status || '').toUpperCase();
  if (value === 'ACCEPTED' || value === 'ONGOING' || value === 'COMPLETED') return 'green';
  if (value === 'REJECTED' || value === 'WITHDRAWN') return 'gray';
  if (value === 'UNDER REVIEW' || value === 'UNDER_REVIEW' || value === 'APPLIED') return 'yellow';
  return 'blue';
};

/**
 * Mentor - OJT Posts.
 *
 * The catalogue itself is public (the RLS policy exposes published postings
 * only), so this screen is read-only on purpose: a mentor does not create or
 * edit a posting, they watch where their own students applied.  The applicant
 * count and the applicant list are the scoped part - both come from
 * `listMentorApplications`, which the database already narrows to the mentor's
 * assigned students.
 */
export function MentorOjtPosts() {
  const { state } = useApp();
  const mentorId = state.currentUser?.id;

  const [rows, setRows] = useState([]);
  const [onlyMine, setOnlyMine] = useState(false);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!mentorId) return;
    setLoading(true);
    setError('');
    try {
      const postings = await listMentorPostings(mentorId);
      // Postings with the mentor's own applicants float to the top; the rest
      // stay in date order so the board still reads as a catalogue.
      setRows(postings);
    } catch (loadError) {
      console.error('[mentor] OJT posts load failed', loadError);
      setError(loadError.message || 'Could not load OJT posts.');
    } finally {
      setLoading(false);
    }
  }, [mentorId]);

  useEffect(() => { load(); }, [load]);

  const visible = useMemo(() => {
    const base = onlyMine ? rows.filter((row) => row.applicantCount > 0) : rows;
    return [...base].sort((a, b) => {
      if (b.applicantCount !== a.applicantCount) return b.applicantCount - a.applicantCount;
      return String(a.title || '').localeCompare(String(b.title || ''));
    });
  }, [rows, onlyMine]);

  const mineTotal = useMemo(
    () => rows.reduce((sum, row) => sum + row.applicantCount, 0),
    [rows]
  );

  const columns = [
    {
      key: 'posting',
      label: 'Posting',
      render: (row) => (
        <div>
          <strong>{row.title || 'Untitled posting'}</strong>
          <div className="mentor-muted">{row.organization || '-'}</div>
        </div>
      )
    },
    { key: 'location', label: 'Location', render: (row) => row.location || '-' },
    { key: 'duration', label: 'Duration', render: (row) => row.duration || '-' },
    { key: 'deadline', label: 'Deadline', render: (row) => fmtDate(row.applicationDeadline) },
    {
      key: 'applicants',
      label: 'My students',
      render: (row) => (
        <Badge color={row.applicantCount > 0 ? 'blue' : 'gray'}>{row.applicantCount}</Badge>
      )
    }
  ];

  return (
    <>
      <MentorQueue
        title="OJT Posts"
        subtitle="Where your assigned students applied. Open a posting to see who from your roster is in it."
        panelTitle="Postings"
        pendingCount={mineTotal}
        countLabel="applications"
        countTone={mineTotal > 0 ? 'blue' : 'gray'}
        loading={loading}
        error={error}
        rows={visible}
        columns={columns}
        filterText={(row) => `${row.title || ''} ${row.organization || ''} ${row.location || ''}`}
        emptyTitle={onlyMine ? 'No applications yet' : 'No postings available'}
        emptyMessage={onlyMine
          ? 'None of your assigned students have applied to a posting yet.'
          : 'Published OJT postings will appear here once an administrator creates one.'}
        onRefresh={load}
        extraControls={(
          <label className="mentor-check">
            <input
              type="checkbox"
              checked={onlyMine}
              onChange={(event) => setOnlyMine(event.target.checked)}
            />
            Only postings with my students
          </label>
        )}
        actions={(row) => (
          <div className="mentor-row-actions">
            <Button size="sm" variant="outline" onClick={() => setDetail(row)}>View</Button>
          </div>
        )}
      />

      <Modal
        isOpen={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail?.title || 'OJT Posting'}
      >
        {detail ? (
          <div className="mentor-detail">
            <p className="mentor-muted">{detail.organization || '-'}</p>
            <p className="mentor-detail-desc">{detail.description || 'No description provided.'}</p>

            <dl className="mentor-facts">
              <div><dt>Location</dt><dd>{detail.location || '-'}</dd></div>
              <div><dt>Setup</dt><dd>{detail.setup || '-'}</dd></div>
              <div><dt>Duration</dt><dd>{detail.duration || '-'}</dd></div>
              <div><dt>Required hours</dt><dd>{detail.requiredHours ? `${detail.requiredHours} h` : '-'}</dd></div>
              <div><dt>Application deadline</dt><dd>{fmtDate(detail.applicationDeadline)}</dd></div>
              <div><dt>Status</dt><dd>{detail.status || '-'}</dd></div>
            </dl>

            <h3 className="mentor-detail-heading">My students who applied</h3>
            {detail.applicants?.length ? (
              <ul className="mentor-applicant-list">
                {detail.applicants.map((applicant) => (
                  <li key={applicant.id}>
                    <span>{applicant.studentName}</span>
                    <Badge color={statusColor(applicant.status)}>{applicant.status || 'Applied'}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mentor-muted">None of your assigned students applied to this posting.</p>
            )}
          </div>
        ) : null}
      </Modal>
    </>
  );
}

export default MentorOjtPosts;
