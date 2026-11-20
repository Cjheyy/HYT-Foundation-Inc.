import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Badge } from '../../components/Badge';
import { Input } from '../../components/Input';
import { Select } from '../../components/Select';
import { EmptyState } from '../../components/EmptyState';
import { Loading } from '../../components/Loading';
import { listMentorStudents, studentProgress, studentStage } from '../../services/mentorService';
import './MentorDashboard.css';

const STAGE_OPTIONS = ['Ongoing', 'Completed', 'Pending', 'Graduated'];

const SORTS = {
  name: (a, b) => String(a.fullName || '').localeCompare(String(b.fullName || '')),
  progress: (a, b) => studentProgress(b) - studentProgress(a),
  hours: (a, b) => Number(b.renderedHours ?? 0) - Number(a.renderedHours ?? 0)
};

/**
 * Every student assigned to the signed-in mentor.
 *
 * The list is scoped by RLS: a mentor who guesses another mentor's student id
 * still gets an empty result from the API, so this page cannot leak a cohort.
 */
export function MentorStudents() {
  const { state } = useApp();
  const mentorId = state.currentUser?.id;

  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  /**
   * `?stage=Ongoing` seeds the filter, so the dashboard's "Ongoing" and
   * "Completed" tiles land on the right list instead of on an unfiltered one.
   * Read once as the initial value - the Select stays the source of truth
   * afterwards, so changing it does not fight the URL.
   */
  const [searchParams] = useSearchParams();
  const [stage, setStage] = useState(() => {
    const requested = searchParams.get('stage');
    return STAGE_OPTIONS.includes(requested) ? requested : '';
  });
  const [sort, setSort] = useState('name');

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!mentorId) return;
      setLoading(true);
      setError('');
      try {
        const rows = await listMentorStudents(mentorId);
        if (!cancelled) setStudents(rows);
      } catch (loadError) {
        console.error('[mentor] students load failed', loadError);
        if (!cancelled) setError(loadError.message || 'Could not load your students.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => { cancelled = true; };
  }, [mentorId]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return students
      .filter((student) => {
        if (!term) return true;
        const haystack = `${student.fullName || ''} ${student.email || ''} ${student.studentId || ''}`.toLowerCase();
        return haystack.includes(term);
      })
      .filter((student) => !stage || studentStage(student) === stage)
      .sort(SORTS[sort] || SORTS.name);
  }, [students, search, stage, sort]);

  return (
    <div className="mentor-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">My Students</h1>
          <p className="page-subtitle">
            {students.length} assigned {students.length === 1 ? 'student' : 'students'}
          </p>
        </div>
      </div>

      <Card className="mentor-panel">
        <div className="mentor-filters">
          <Input
            placeholder="Search by name, email or student ID..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search students"
          />
          <Select
            placeholder="All stages"
            value={stage}
            onChange={(event) => setStage(event.target.value)}
            options={STAGE_OPTIONS}
            aria-label="Filter by stage"
          />
          <Select
            placeholder="Sort"
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            options={[
              { value: 'name', label: 'Name (A–Z)' },
              { value: 'progress', label: 'Progress (high to low)' },
              { value: 'hours', label: 'Verified hours' }
            ]}
            aria-label="Sort students"
          />
        </div>

        {error ? (
          <p className="mentor-error" role="alert">{error}</p>
        ) : loading ? (
          <Loading />
        ) : visible.length === 0 ? (
          <EmptyState
            icon="briefcase"
            title={students.length === 0 ? 'No students assigned yet' : 'No matching students'}
            message={students.length === 0
              ? 'An administrator assigns students to you.'
              : 'Try a different search term or stage filter.'}
          />
        ) : (
          <div className="mentor-table-wrap">
            <table className="mentor-table">
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Student ID</th>
                  <th scope="col">Stage</th>
                  <th scope="col">Hours</th>
                  <th scope="col">Progress</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((student) => {
                  const progress = studentProgress(student);
                  const required = Number(student.requiredHours ?? 0);
                  const rendered = Number(student.renderedHours ?? 0);
                  return (
                    <tr key={student.id}>
                      <td>
                        <Link to={`/mentor/students/${student.id}`} className="mentor-link">
                          {student.fullName || student.email}
                        </Link>
                        {student.email ? (
                          <div className="mentor-progress-label">{student.email}</div>
                        ) : null}
                      </td>
                      <td>{student.studentId || '-'}</td>
                      <td>
                        <Badge color={progress >= 100 ? 'green' : progress > 0 ? 'blue' : 'gray'}>
                          {studentStage(student)}
                        </Badge>
                      </td>
                      <td>{rendered} / {required || '-'} h</td>
                      <td>
                        <div className="mentor-progress" role="img" aria-label={`${progress}% complete`}>
                          <span style={{ width: `${progress}%` }} />
                        </div>
                        <span className="mentor-progress-label">{progress}%</span>
                      </td>
                      <td>
                        <Link to={`/mentor/students/${student.id}`} className="mentor-panel-link">
                          Open
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export default MentorStudents;
