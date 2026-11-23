import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card } from './Card';
import { Badge } from './Badge';
import { EmptyState } from './EmptyState';
import { getMentorOverview } from '../services/mentorService';
import { DASHBOARD_DATA_CHANGED_EVENT } from './AdminDashboardMetrics';
import '../pages/mentor/MentorDashboard.css';

/**
 * Admin dashboard - mentor and assignment snapshot.
 *
 * Answers the three questions the admin now owns: how many mentors are active,
 * who is still unassigned, and where the pending approvals are sitting.  Every
 * number is counted from the same roster the Mentors page uses, so the two
 * screens can never disagree.
 *
 * Refreshes on the same `hyt:dashboard-data-changed` event the rest of the
 * dashboard listens to, so approving something on another screen updates this
 * card without a reload.
 */
export function MentorSnapshot() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setData(await getMentorOverview());
    } catch (loadError) {
      console.error('[admin] mentor snapshot failed', loadError);
      setError(loadError.message || 'Could not load the mentor snapshot.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const refresh = () => { load(); };
    window.addEventListener(DASHBOARD_DATA_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(DASHBOARD_DATA_CHANGED_EVENT, refresh);
  }, [load]);

  if (loading) {
    return (
      <Card className="mentor-panel">
        <p className="mentor-muted">Loading mentor snapshot…</p>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="mentor-panel">
        <p className="mentor-error" role="alert">{error}</p>
      </Card>
    );
  }

  const mentors = data?.mentors || [];
  const unassigned = data?.unassigned || [];
  const active = mentors.filter((mentor) => mentor.isActive !== false);
  const disabled = mentors.length - active.length;
  const totalPending = mentors.reduce((sum, mentor) => sum + mentor.pending, 0);
  const totalStudents = mentors.reduce((sum, mentor) => sum + mentor.studentCount, 0);

  return (
    <Card className="mentor-panel">
      <div className="mentor-panel-header">
        <h2 className="mentor-panel-title">Mentors &amp; assignments</h2>
        <Link to="/admin/mentors" className="mentor-panel-link">Manage mentors</Link>
      </div>

      <div className="mentor-metrics" style={{ marginBottom: 18 }}>
        <div className="mentor-metric" style={{ padding: 0 }}>
          <span className="mentor-metric-value">{mentors.length}</span>
          <span className="mentor-metric-label">Mentors</span>
        </div>
        <div className="mentor-metric" style={{ padding: 0 }}>
          <span className="mentor-metric-value">{active.length}</span>
          <span className="mentor-metric-label">Active</span>
        </div>
        <div className="mentor-metric" style={{ padding: 0 }}>
          <span className="mentor-metric-value">{disabled}</span>
          <span className="mentor-metric-label">Disabled</span>
        </div>
        <div className="mentor-metric" style={{ padding: 0 }}>
          <span className="mentor-metric-value">{totalStudents}</span>
          <span className="mentor-metric-label">Assigned students</span>
        </div>
        <div className="mentor-metric" style={{ padding: 0 }}>
          <span className="mentor-metric-value">{unassigned.length}</span>
          <span className="mentor-metric-label">Unassigned</span>
        </div>
        <div className="mentor-metric" style={{ padding: 0 }}>
          <span className={`mentor-metric-value ${totalPending > 0 ? 'mentor-metric--warning' : ''}`}>{totalPending}</span>
          <span className="mentor-metric-label">Pending across mentors</span>
        </div>
      </div>

      {mentors.length === 0 ? (
        <EmptyState
          icon="users"
          title="No mentors yet"
          message="Create a mentor account, then assign students to it."
        />
      ) : (
        <div className="mentor-table-wrap">
          <table className="mentor-table">
            <thead>
              <tr>
                <th scope="col">Mentor</th>
                <th scope="col">Students</th>
                <th scope="col">Completed</th>
                <th scope="col">Pending</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {mentors.map((mentor) => (
                <tr key={mentor.id}>
                  <td>
                    <Link to={`/admin/mentors/${mentor.id}`} className="mentor-link">
                      {mentor.fullName || mentor.email}
                    </Link>
                  </td>
                  <td>{mentor.studentCount}</td>
                  <td>{mentor.completed}</td>
                  <td>
                    {mentor.pending > 0
                      ? <Badge color="yellow">{mentor.pending}</Badge>
                      : <span className="mentor-muted">0</span>}
                  </td>
                  <td>
                    <Badge color={mentor.isActive === false ? 'red' : 'green'}>
                      {mentor.isActive === false ? 'Disabled' : 'Active'}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {unassigned.length > 0 ? (
        <p className="mentor-muted" style={{ marginTop: 14 }}>
          {unassigned.length} student(s) still have no mentor. Assign them so their approvals have an owner.
        </p>
      ) : null}
    </Card>
  );
}

export default MentorSnapshot;
