import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Card } from '../../components/Card';
import { Badge } from '../../components/Badge';
import { EmptyState } from '../../components/EmptyState';
import { Loading } from '../../components/Loading';
import {
  PROGRAM_LABELS,
  getMentorHistory,
  getMentorStudent,
  listMentorStudents,
  mentorProgramOf,
  normaliseExpertise,
  studentProgress,
  studentStage
} from '../../services/mentorService';
import '../mentor/MentorDashboard.css';

const formatDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
};

/**
 * Admin → Mentors → one mentor.
 *
 * Shows the current cohort and, separately, the full supervision history so a
 * reassignment or a graduated student is not erased from the record.  Read-only
 * on purpose: assignment happens on the Mentors list, where the unassigned pool
 * is visible in the same dialog.
 */
export function MentorDetail() {
  const { mentorId } = useParams();
  const [mentor, setMentor] = useState(null);
  const [students, setStudents] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!mentorId) return;
    setLoading(true);
    setError('');
    try {
      const [profile, studentRows, historyRows] = await Promise.all([
        getMentorStudent(mentorId),
        listMentorStudents(mentorId),
        getMentorHistory(mentorId)
      ]);
      setMentor(profile);
      setStudents(studentRows);
      setHistory(historyRows);
    } catch (loadError) {
      console.error('[admin] mentor detail failed', loadError);
      setError(loadError.message || 'Could not load this mentor.');
    } finally {
      setLoading(false);
    }
  }, [mentorId]);

  useEffect(() => { load(); }, [load]);

  const totals = useMemo(() => {
    let verified = 0;
    let required = 0;
    let completed = 0;
    students.forEach((student) => {
      const req = Number(student.requiredHours ?? 0);
      const ren = Number(student.renderedHours ?? 0);
      required += req;
      verified += ren;
      if (req > 0 && ren >= req) completed += 1;
    });
    return {
      verified: Math.round(verified * 100) / 100,
      required,
      completed,
      ongoing: students.length - completed
    };
  }, [students]);

  if (loading) return <div className="mentor-page"><Loading /></div>;

  if (error || !mentor) {
    return (
      <div className="mentor-page">
        <Card className="mentor-panel">
          <p className="mentor-error" role="alert">{error || 'Mentor not found.'}</p>
          <Link to="/admin/mentors" className="mentor-panel-link">Back to mentors</Link>
        </Card>
      </div>
    );
  }

  // `expertise` is a text[] in Postgres but a plain string while an admin is
  // still typing it, so normalise rather than assume the array shape.
  const expertise = normaliseExpertise(mentor.expertise);

  return (
    <div className="mentor-page">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
        <div>
          <h1 className="page-title">{mentor.fullName || mentor.email}</h1>
          <p className="page-subtitle">
            {mentor.email} · joined {formatDate(mentor.createdAt)}
          </p>
          <p style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Badge color={mentorProgramOf(mentor) === 'TRAINEE' ? 'orange' : 'blue'}>
              {PROGRAM_LABELS[mentorProgramOf(mentor)]} mentor
            </Badge>
            <span className="mentor-muted">
              Only {PROGRAM_LABELS[mentorProgramOf(mentor)]} students can be assigned to this mentor.
            </span>
          </p>
        </div>
        <Link to="/admin/mentors" className="mentor-panel-link">Back to mentors</Link>
      </div>

      <Card className="mentor-panel">
        <div className="mentor-panel-header">
          <h2 className="mentor-panel-title">Profile</h2>
          <span className="mentor-progress-label">Set from the Mentors list</span>
        </div>
        <dl className="mentor-profile-facts">
          <div>
            <dt>Department handled</dt>
            <dd>
              {mentor.department || <span className="mentor-missing">Not set</span>}
            </dd>
          </div>
          <div>
            <dt>Major / specialization</dt>
            <dd>
              {mentor.specialization || <span className="mentor-missing">Not set</span>}
            </dd>
          </div>
          <div>
            <dt>Expertise</dt>
            <dd>
              {expertise.length === 0 ? (
                <span className="mentor-missing">Not set</span>
              ) : (
                <span className="mentor-expertise-chips">
                  {expertise.map((item) => (
                    <span className="mentor-expertise-chip" key={item}>{item}</span>
                  ))}
                </span>
              )}
            </dd>
          </div>
        </dl>
      </Card>

      <div className="mentor-metrics">
        <Card className="metric-card mentor-metric mentor-metric--info">
          <span className="mentor-metric-value">{students.length}</span>
          <span className="mentor-metric-label">Assigned students</span>
        </Card>
        <Card className="metric-card mentor-metric">
          <span className="mentor-metric-value">{totals.ongoing}</span>
          <span className="mentor-metric-label">Ongoing</span>
        </Card>
        <Card className="metric-card mentor-metric mentor-metric--success">
          <span className="mentor-metric-value">{totals.completed}</span>
          <span className="mentor-metric-label">Completed</span>
        </Card>
        <Card className="metric-card mentor-metric">
          <span className="mentor-metric-value">{totals.verified}</span>
          <span className="mentor-metric-label">Verified hours</span>
        </Card>
        <Card className="metric-card mentor-metric">
          <span className="mentor-metric-value">{totals.required || '-'}</span>
          <span className="mentor-metric-label">Required hours</span>
        </Card>
      </div>

      <Card className="mentor-panel">
        <div className="mentor-panel-header">
          <h2 className="mentor-panel-title">Current students</h2>
        </div>
        {students.length === 0 ? (
          <EmptyState icon="users" title="No students assigned" message="Assign students from the Mentors list." />
        ) : (
          <div className="mentor-table-wrap">
            <table className="mentor-table">
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Stage</th>
                  <th scope="col">Hours</th>
                  <th scope="col">Progress</th>
                </tr>
              </thead>
              <tbody>
                {students.map((student) => {
                  const progress = studentProgress(student);
                  return (
                    <tr key={student.id}>
                      <td>
                        <Link to={`/mentor/students/${student.id}`} className="mentor-link">
                          {student.fullName || student.email}
                        </Link>
                      </td>
                      <td><Badge color={progress >= 100 ? 'green' : 'blue'}>{studentStage(student)}</Badge></td>
                      <td>{Number(student.renderedHours ?? 0)} / {Number(student.requiredHours ?? 0) || '-'}</td>
                      <td>
                        <div className="mentor-progress" role="img" aria-label={`${progress}% complete`}>
                          <span style={{ width: `${progress}%` }} />
                        </div>
                        <span className="mentor-progress-label">{progress}%</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="mentor-panel">
        <div className="mentor-panel-header">
          <h2 className="mentor-panel-title">Supervision history</h2>
          <span className="mentor-progress-label">{history.length} assignment(s)</span>
        </div>
        {history.length === 0 ? (
          <p className="mentor-muted">No assignments recorded yet.</p>
        ) : (
          <div className="mentor-table-wrap">
            <table className="mentor-table">
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Assigned</th>
                  <th scope="col">Ended</th>
                  <th scope="col">Note</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row.id}>
                    <td>{row.student?.fullName || row.student?.email || row.studentId}</td>
                    <td>{formatDate(row.assignedAt)}</td>
                    <td>
                      {row.unassignedAt
                        ? formatDate(row.unassignedAt)
                        : <Badge color="green">Current</Badge>}
                    </td>
                    <td>{row.note || '-'}</td>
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

export default MentorDetail;
