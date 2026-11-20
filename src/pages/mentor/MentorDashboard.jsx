import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Loading } from '../../components/Loading';
import { getMentorWorkload, studentProgress, studentStage } from '../../services/mentorService';
import '../../components/AdminDashboardMetrics.css';
import './MentorDashboard.css';

/**
 * Mentor dashboard.
 *
 * Every figure is counted from rows the mentor is allowed to read - there is no
 * sample data and no hardcoded total.  If the mentor has no students the page
 * says so instead of rendering eight zeroes.
 */
export function MentorDashboard() {
  const { state } = useApp();
  const { currentUser } = state;
  const mentorId = currentUser?.id;

  const [workload, setWorkload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!mentorId) return;
    setLoading(true);
    setError('');
    try {
      const next = await getMentorWorkload(mentorId);
      setWorkload(next);
    } catch (loadError) {
      console.error('[mentor] dashboard load failed', loadError);
      setError(loadError.message || 'Could not load your dashboard.');
    } finally {
      setLoading(false);
    }
  }, [mentorId]);

  useEffect(() => { load(); }, [load]);

  /**
   * Each figure is also a shortcut to the screen that owns it, so a pending
   * count is one click from the queue it is counting.  `to` is the module, not
   * a filtered view: the destination pages already scope to this mentor.
   */
  const metrics = useMemo(() => {
    if (!workload) return [];
    return [
      { key: 'students', label: 'Assigned students', value: workload.totalStudents, tone: 'neutral', to: '/mentor/students' },
      { key: 'ongoing', label: 'Ongoing', value: workload.ongoing, tone: 'info', to: '/mentor/students?stage=Ongoing' },
      { key: 'completed', label: 'Completed', value: workload.completed, tone: 'success', to: '/mentor/students?stage=Completed' },
      { key: 'behind', label: 'Behind schedule', value: workload.behindSchedule, tone: workload.behindSchedule > 0 ? 'warning' : 'neutral', to: '/mentor/students' },
      { key: 'attendance', label: 'Pending attendance', value: workload.pendingAttendance, tone: workload.pendingAttendance > 0 ? 'warning' : 'neutral', to: '/mentor/attendance' },
      { key: 'reports', label: 'Pending reports', value: workload.pendingReports, tone: workload.pendingReports > 0 ? 'warning' : 'neutral', to: '/mentor/daily-reports' },
      { key: 'absences', label: 'Pending absences', value: workload.pendingAbsences, tone: workload.pendingAbsences > 0 ? 'warning' : 'neutral', to: '/mentor/absences' },
      { key: 'hours', label: 'Verified hours', value: workload.verifiedHours, tone: 'neutral', to: '/mentor/dtr' }
    ];
  }, [workload]);

  const attention = useMemo(
    () => (workload?.students || [])
      .slice()
      .sort((a, b) => studentProgress(a) - studentProgress(b))
      .slice(0, 5),
    [workload]
  );

  return (
    <div className="mentor-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Mentor Dashboard</h1>
          <p className="page-subtitle">
            Supervision overview for {currentUser?.fullName || 'your students'}
          </p>
        </div>
      </div>

      {error ? (
        <Card>
          <p className="mentor-error" role="alert">{error}</p>
          <Button size="sm" onClick={load}>Try again</Button>
        </Card>
      ) : loading ? (
        <Loading />
      ) : !workload || workload.totalStudents === 0 ? (
        <EmptyState
          icon="briefcase"
          title="No students assigned yet"
          message="An administrator assigns students to you. Once they do, their progress appears here."
        />
      ) : (
        <>
          <div className="mentor-metrics mentor-metrics--dashboard">
            {metrics.map((metric) => (
              /* A real link, not a clickable div: the metric is a shortcut to
                 the module that owns the figure, so it must middle-click and
                 sit in the tab order like any other navigation. */
              <Link
                key={metric.key}
                to={metric.to}
                className={`card metric-card mentor-metric mentor-metric--${metric.tone} mentor-metric--link`}
                aria-label={`${metric.label}: ${metric.value}`}
              >
                <span className="mentor-metric-value">{metric.value}</span>
                <span className="mentor-metric-label">{metric.label}</span>
                <span className="mentor-metric-go" aria-hidden="true">&#8594;</span>
              </Link>
            ))}
          </div>

          <Card className="mentor-panel">
            <div className="mentor-panel-header">
              <h2 className="mentor-panel-title">Students needing attention</h2>
              <Link to="/mentor/students" className="mentor-panel-link">View all students</Link>
            </div>

            {attention.length === 0 ? (
              <p className="mentor-muted">Nothing outstanding.</p>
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
                    {attention.map((student) => {
                      const progress = studentProgress(student);
                      const required = Number(student.requiredHours ?? 0);
                      const rendered = Number(student.renderedHours ?? 0);
                      return (
                        <tr key={student.id}>
                          <td>
                            <Link to={`/mentor/students/${student.id}`} className="mentor-link">
                              {student.fullName || student.email}
                            </Link>
                          </td>
                          <td><Badge color={progress >= 100 ? 'green' : 'blue'}>{studentStage(student)}</Badge></td>
                          <td>{rendered} / {required || '-'} h</td>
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
        </>
      )}
    </div>
  );
}

export default MentorDashboard;
