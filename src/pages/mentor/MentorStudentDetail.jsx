import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Card } from '../../components/Card';
import { Badge } from '../../components/Badge';
import { EmptyState } from '../../components/EmptyState';
import { Loading } from '../../components/Loading';
import {
  getMentorStudent,
  getStudentAbsences,
  getStudentAttendance,
  getStudentReports,
  studentProgress,
  studentStage
} from '../../services/mentorService';
import { normalizeStatus } from '../../services/supabaseService';
import './MentorDashboard.css';

const TABS = [
  { key: 'attendance', label: 'Attendance' },
  { key: 'reports', label: 'Daily Reports' },
  { key: 'absences', label: 'Absence Reports' }
];

const statusColor = (value) => {
  const status = normalizeStatus(value);
  if (['APPROVED', 'ACCEPTED', 'CLOCKED_IN', 'NOTED'].includes(status)) return 'green';
  if (['REJECTED', 'VOID', 'DECLINED'].includes(status)) return 'red';
  if (status.startsWith('PENDING') || status === 'SUBMITTED') return 'yellow';
  return 'gray';
};

const formatDateTime = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
};

const formatDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
};

/**
 * A mentor's view of one assigned student.
 *
 * Read-only by design: approvals happen on the dedicated approval screens, so
 * this page answers "where is this student" without offering a second, subtly
 * different approve button.
 */
export function MentorStudentDetail() {
  const { studentId } = useParams();
  const [student, setStudent] = useState(null);
  const [attendance, setAttendance] = useState([]);
  const [reports, setReports] = useState([]);
  const [absences, setAbsences] = useState([]);
  const [tab, setTab] = useState('attendance');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!studentId) return;
    setLoading(true);
    setError('');
    try {
      const profile = await getMentorStudent(studentId);
      if (!profile) {
        setStudent(null);
        setError('That student is not assigned to you.');
        return;
      }
      setStudent(profile);
      const [attendanceRows, reportRows, absenceRows] = await Promise.all([
        getStudentAttendance(studentId),
        getStudentReports(studentId),
        getStudentAbsences(studentId)
      ]);
      setAttendance(attendanceRows);
      setReports(reportRows);
      setAbsences(absenceRows);
    } catch (loadError) {
      console.error('[mentor] student detail failed', loadError);
      setError(loadError.message || 'Could not load this student.');
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <div className="mentor-page"><Loading /></div>;

  if (error || !student) {
    return (
      <div className="mentor-page">
        <Card className="mentor-panel">
          <p className="mentor-error" role="alert">{error || 'Student not found.'}</p>
          <Link to="/mentor/students" className="mentor-panel-link">Back to my students</Link>
        </Card>
      </div>
    );
  }

  const progress = studentProgress(student);
  const required = Number(student.requiredHours ?? 0);
  const rendered = Number(student.renderedHours ?? 0);
  const remaining = Math.max(0, Math.round((required - rendered) * 100) / 100);

  return (
    <div className="mentor-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{student.fullName || student.email}</h1>
          <p className="page-subtitle">
            {[student.studentId, student.course, student.school].filter(Boolean).join(' · ') || 'Student profile'}
          </p>
        </div>
        <Link to="/mentor/students" className="mentor-panel-link">Back to my students</Link>
      </div>

      <div className="mentor-metrics">
        <Card className="metric-card mentor-metric mentor-metric--info">
          <span className="mentor-metric-value">{studentStage(student)}</span>
          <span className="mentor-metric-label">Stage</span>
        </Card>
        <Card className="metric-card mentor-metric">
          <span className="mentor-metric-value">{rendered}</span>
          <span className="mentor-metric-label">Verified hours</span>
        </Card>
        <Card className="metric-card mentor-metric">
          <span className="mentor-metric-value">{required || '-'}</span>
          <span className="mentor-metric-label">Required hours</span>
        </Card>
        <Card className="metric-card mentor-metric">
          <span className="mentor-metric-value">{required ? remaining : '-'}</span>
          <span className="mentor-metric-label">Remaining</span>
        </Card>
        <Card className="metric-card mentor-metric mentor-metric--success">
          <span className="mentor-metric-value">{progress}%</span>
          <span className="mentor-metric-label">Progress</span>
        </Card>
      </div>

      <Card className="mentor-panel">
        <div className="mentor-tabs" role="tablist" aria-label="Student records">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              className={`mentor-tab ${tab === item.key ? 'active' : ''}`}
              onClick={() => setTab(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'attendance' ? (
          attendance.length === 0 ? (
            <EmptyState icon="check" title="No attendance yet" message="This student has not filed any attendance." />
          ) : (
            <div className="mentor-table-wrap">
              <table className="mentor-table">
                <thead>
                  <tr>
                    <th scope="col">Time in</th>
                    <th scope="col">Time out</th>
                    <th scope="col">Hours</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {attendance.map((row) => (
                    <tr key={row.id}>
                      <td>{formatDateTime(row.timeIn || row.createdAt)}</td>
                      <td>{formatDateTime(row.timeOut)}</td>
                      <td>{row.renderedHours ?? '-'}</td>
                      <td><Badge color={statusColor(row.status)}>{row.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {tab === 'reports' ? (
          reports.length === 0 ? (
            <EmptyState icon="file" title="No daily reports" message="This student has not filed a daily report." />
          ) : (
            <div className="mentor-table-wrap">
              <table className="mentor-table">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Summary</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.map((row) => (
                    <tr key={row.id}>
                      <td>{formatDate(row.reportDate)}</td>
                      <td>{String(row.accomplishments || '').slice(0, 90) || '-'}</td>
                      <td><Badge color={statusColor(row.status)}>{row.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {tab === 'absences' ? (
          absences.length === 0 ? (
            <EmptyState icon="inbox" title="No absence reports" message="This student has not filed an absence report." />
          ) : (
            <div className="mentor-table-wrap">
              <table className="mentor-table">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Reason</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {absences.map((row) => (
                    <tr key={row.id}>
                      <td>{formatDate(row.absenceDate)}</td>
                      <td>{String(row.reason || '').slice(0, 90) || '-'}</td>
                      <td><Badge color={statusColor(row.status)}>{row.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </Card>
    </div>
  );
}

export default MentorStudentDetail;
