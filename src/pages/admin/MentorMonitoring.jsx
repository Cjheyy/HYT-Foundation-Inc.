import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import { Card } from '../../components/Card';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { Select } from '../../components/Select';
import { Modal } from '../../components/Modal';
import { EmptyState } from '../../components/EmptyState';
import { Loading } from '../../components/Loading';
import {
  MENTOR_PROGRAMS,
  PROGRAM_LABELS,
  assignStudentToMentor,
  createMentorAccount,
  getMentorOverview,
  mentorProgramOf,
  setMentorProgram,
  studentProgramOf
} from '../../services/mentorService';
import { setUserActiveStatus } from '../../services/supabaseService';
import '../mentor/MentorDashboard.css';

const emptyMentorForm = { fullName: '', email: '', password: '', program: 'OJT' };

/**
 * Admin → Mentors.
 *
 * The single place a mentor account is created, enabled, disabled, or given
 * students.  Mentors cannot reach this page (ProtectedRoute requires ADMIN) and
 * cannot promote themselves: the RPC behind it checks is_hyt_admin().
 */
export function MentorMonitoring() {
  const [overview, setOverview] = useState({ mentors: [], unassigned: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  // Trainee mentors and OJT mentors are different jobs. The filter keeps them
  // separable in the list; it never merges the two rosters.
  const [programFilter, setProgramFilter] = useState('');
  const [busyId, setBusyId] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(emptyMentorForm);
  const [creating, setCreating] = useState(false);

  const [assignTarget, setAssignTarget] = useState(null);
  const [selectedStudents, setSelectedStudents] = useState([]);
  const [assigning, setAssigning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setOverview(await getMentorOverview());
    } catch (loadError) {
      console.error('[admin] mentor overview failed', loadError);
      setError(loadError.message || 'Could not load mentors.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return overview.mentors
      .filter((mentor) => {
        if (!term) return true;
        return `${mentor.fullName || ''} ${mentor.email || ''}`.toLowerCase().includes(term);
      })
      .filter((mentor) => {
        if (statusFilter === 'active') return mentor.isActive !== false;
        if (statusFilter === 'disabled') return mentor.isActive === false;
        return true;
      })
      .filter((mentor) => !programFilter || mentorProgramOf(mentor) === programFilter);
  }, [overview.mentors, search, statusFilter, programFilter]);

  const programCounts = useMemo(() => {
    const counts = { TRAINEE: 0, OJT: 0 };
    overview.mentors.forEach((mentor) => {
      counts[mentorProgramOf(mentor)] += 1;
    });
    return counts;
  }, [overview.mentors]);

  // Only students from the mentor's own program can be offered for assignment.
  // The database refuses a mismatch as well (assign_student_to_mentor), but a
  // list that cannot be picked wrong is better than an error after the click.
  const assignableStudents = useMemo(() => {
    if (!assignTarget) return [];
    const program = mentorProgramOf(assignTarget);
    return overview.unassigned.filter((student) => studentProgramOf(student) === program);
  }, [overview.unassigned, assignTarget]);

  const toggleActive = async (mentor) => {
    setBusyId(mentor.id);
    try {
      await setUserActiveStatus(mentor.id, mentor.isActive === false);
      toast.success(mentor.isActive === false ? 'Mentor enabled.' : 'Mentor disabled.');
      await load();
    } catch (toggleError) {
      console.error('[admin] toggle mentor failed', toggleError);
      toast.error(toggleError.message || 'Could not change the account status.');
    } finally {
      setBusyId('');
    }
  };

  const changeProgram = async (mentor, program) => {
    if (mentorProgramOf(mentor) === program) return;
    setBusyId(mentor.id);
    try {
      await setMentorProgram(mentor.id, program);
      toast.success(`${mentor.fullName || mentor.email} is now a ${PROGRAM_LABELS[program]} mentor.`);
      await load();
    } catch (programError) {
      console.error('[admin] change mentor program failed', programError);
      toast.error(programError.message || 'Could not change the mentor program.');
    } finally {
      setBusyId('');
    }
  };

  const submitCreate = async (event) => {
    event.preventDefault();
    const fullName = form.fullName.trim();
    const email = form.email.trim();
    const password = form.password;

    if (!fullName || !email) {
      toast.error('Name and email are required.');
      return;
    }
    if (password.length < 8) {
      toast.error('Password must be at least 8 characters.');
      return;
    }

    setCreating(true);
    try {
      const result = await createMentorAccount({ email, password, fullName });
      // The account is a mentor at this point; the program is a separate write
      // so a failure here cannot leave a half-created account behind. If the
      // RPC is missing (migration not run yet) the mentor simply stays on the
      // default and the toast says so.
      try {
        await setMentorProgram(result.userId, form.program);
      } catch (programError) {
        console.error('[admin] set mentor program failed', programError);
        toast.warning('Mentor created, but the program could not be set. Run db/migrations/MENTOR_PROGRAM_SCOPING.sql, then set it from the mentor row.');
      }
      toast.success('Mentor account created.');
      if (result.needsEmailConfirmation) {
        toast.warning('Email confirmation is switched on in Supabase. Confirm the address before the mentor can sign in.');
      }
      setForm(emptyMentorForm);
      setCreateOpen(false);
      await load();
    } catch (createError) {
      console.error('[admin] create mentor failed', createError);
      toast.error(createError.message || 'Could not create the mentor account.');
    } finally {
      setCreating(false);
    }
  };

  const openAssign = (mentor) => {
    setAssignTarget(mentor);
    setSelectedStudents([]);
  };

  const toggleStudent = (id) => {
    setSelectedStudents((previous) => (
      previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]
    ));
  };

  const submitAssign = async () => {
    if (!assignTarget || selectedStudents.length === 0) return;
    setAssigning(true);
    try {
      // Sequential on purpose: each call closes the previous open assignment and
      // opens a new one, so two writes for the same student must not race.
      for (const studentId of selectedStudents) {
        // eslint-disable-next-line no-await-in-loop
        await assignStudentToMentor(studentId, assignTarget.id, 'Assigned by administrator');
      }
      toast.success(`${selectedStudents.length} student(s) assigned.`);
      setAssignTarget(null);
      setSelectedStudents([]);
      await load();
    } catch (assignError) {
      console.error('[admin] assign students failed', assignError);
      toast.error(assignError.message || 'Could not assign the selected students.');
    } finally {
      setAssigning(false);
    }
  };

  return (
    <div className="mentor-page">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
        <div>
          <h1 className="page-title">Mentors</h1>
          <p className="page-subtitle">
            {overview.mentors.length} mentor account(s) · {overview.unassigned.length} student(s) unassigned
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>Create mentor</Button>
      </div>

      <Card className="mentor-panel">
        <div className="mentor-filters">
          <Input
            placeholder="Search by name or email..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search mentors"
          />
          <Select
            placeholder="All accounts"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            options={[
              { value: 'active', label: 'Active only' },
              { value: 'disabled', label: 'Disabled only' }
            ]}
            aria-label="Filter by account status"
          />
          <Select
            placeholder={`All programs (${overview.mentors.length})`}
            value={programFilter}
            onChange={(event) => setProgramFilter(event.target.value)}
            options={MENTOR_PROGRAMS.map((program) => ({
              value: program,
              label: `${PROGRAM_LABELS[program]} mentors (${programCounts[program]})`
            }))}
            aria-label="Filter by program"
          />
        </div>

        {error ? (
          <p className="mentor-error" role="alert">{error}</p>
        ) : loading ? (
          <Loading />
        ) : visible.length === 0 ? (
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
                  <th scope="col">Program</th>
                  <th scope="col">Account</th>
                  <th scope="col">Students</th>
                  <th scope="col">Ongoing</th>
                  <th scope="col">Completed</th>
                  <th scope="col">Pending</th>
                  <th scope="col">Hours</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((mentor) => (
                  <tr key={mentor.id}>
                    <td>
                      <Link to={`/admin/mentors/${mentor.id}`} className="mentor-link">
                        {mentor.fullName || mentor.email}
                      </Link>
                      <div className="mentor-progress-label">{mentor.email}</div>
                    </td>
                    <td>
                      <select
                        className="mentor-program-select"
                        value={mentorProgramOf(mentor)}
                        onChange={(event) => changeProgram(mentor, event.target.value)}
                        disabled={busyId === mentor.id}
                        aria-label={`Program for ${mentor.fullName || mentor.email}`}
                      >
                        {MENTOR_PROGRAMS.map((program) => (
                          <option key={program} value={program}>{PROGRAM_LABELS[program]}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <Badge color={mentor.isActive === false ? 'red' : 'green'}>
                        {mentor.isActive === false ? 'Disabled' : 'Active'}
                      </Badge>
                    </td>
                    <td>{mentor.studentCount}</td>
                    <td>{mentor.ongoing}</td>
                    <td>{mentor.completed}</td>
                    <td>
                      {mentor.pending > 0
                        ? <Badge color="yellow">{mentor.pending}</Badge>
                        : <span className="mentor-muted">0</span>}
                    </td>
                    <td>{mentor.verifiedHours} / {mentor.requiredHours || '-'}</td>
                    <td>
                      <div className="mentor-row-actions">
                        <Button size="sm" variant="outline" onClick={() => openAssign(mentor)}>
                          Assign
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === mentor.id}
                          onClick={() => toggleActive(mentor)}
                        >
                          {mentor.isActive === false ? 'Enable' : 'Disable'}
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

      {/* Create mentor */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create mentor account">
        <form onSubmit={submitCreate}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Input
              label="Full name"
              value={form.fullName}
              onChange={(event) => setForm({ ...form, fullName: event.target.value })}
              required
            />
            <Input
              label="Email"
              type="email"
              value={form.email}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
              required
            />
            <Input
              label="Temporary password"
              type="password"
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
              help="At least 8 characters. Share it with the mentor and ask them to change it."
              required
            />
            <Select
              label="Program"
              value={form.program}
              onChange={(event) => setForm({ ...form, program: event.target.value })}
              options={MENTOR_PROGRAMS.map((program) => ({ value: program, label: PROGRAM_LABELS[program] }))}
              help="A Trainee mentor only takes Trainees; an OJT mentor only takes OJT/Intern students."
              required
            />
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={creating}>{creating ? 'Creating...' : 'Create mentor'}</Button>
          </div>
        </form>
      </Modal>

      {/* Assign students */}
      <Modal
        isOpen={Boolean(assignTarget)}
        onClose={() => setAssignTarget(null)}
        title={assignTarget ? `Assign ${PROGRAM_LABELS[mentorProgramOf(assignTarget)]} students to ${assignTarget.fullName || assignTarget.email}` : 'Assign students'}
      >
        {assignableStudents.length === 0 ? (
          <p className="mentor-muted">
            {overview.unassigned.length === 0
              ? 'Every student already has a mentor.'
              : `No unassigned ${PROGRAM_LABELS[mentorProgramOf(assignTarget)]} students. The ${overview.unassigned.length} student(s) still without a mentor belong to the other program, so they need a ${PROGRAM_LABELS[mentorProgramOf(assignTarget)] === 'Trainee' ? 'Trainee' : 'OJT'} mentor.`}
          </p>
        ) : (
          <>
            <p className="mentor-muted" style={{ marginBottom: 12 }}>
              {assignableStudents.length} unassigned {PROGRAM_LABELS[mentorProgramOf(assignTarget)]} student(s).
            </p>
            <div style={{ maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {assignableStudents.map((student) => (
                <label key={student.id} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14 }}>
                  <input
                    type="checkbox"
                    checked={selectedStudents.includes(student.id)}
                    onChange={() => toggleStudent(student.id)}
                  />
                  <span>
                    {student.fullName || student.email}
                    <span className="mentor-progress-label"> · {student.role}</span>
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <Button variant="outline" onClick={() => setAssignTarget(null)}>Cancel</Button>
          <Button onClick={submitAssign} disabled={assigning || selectedStudents.length === 0}>
            {assigning ? 'Assigning...' : `Assign ${selectedStudents.length || ''}`.trim()}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

export default MentorMonitoring;
