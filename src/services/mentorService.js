import { createClient } from '@supabase/supabase-js';
import { supabase, toCamelCase } from '../config/supabase';
import { normalizeStatus } from './supabaseService';

/**
 * Mentor data access.
 *
 * Everything here is scoped by the database, not by this file: the RLS policies
 * added in `db/migrations/MENTOR_ROLE_MIGRATION.sql` only let a mentor SELECT
 * rows for students whose `users.mentor_id` is their own id.  The `.eq`/`.in`
 * filters below narrow the query for efficiency - they are not the security
 * boundary.  Removing them would return an empty set, not another mentor's
 * students.
 */

// Spellings that already exist in `users.role`. The constraint added by the
// mentor migration accepts all of them.
export const STUDENT_ROLE_VALUES = [
  'Trainee',
  'TRAINEE',
  'OJT/Intern',
  'OJT/INTERN',
  'STUDENT'
];

const requireClient = () => {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase;
};

const mapRows = (rows) => (rows || []).map((row) => toCamelCase(row));

const studentName = (row) =>
  row?.fullName || row?.full_name || row?.email || 'Unnamed student';

/* -------------------------------------------------------------------------
 * Program scoping
 *
 * HYT runs exactly two student programs - Trainee and OJT/Intern - and a
 * mentor belongs to one of them. The program is DERIVED from `users.role`
 * rather than stored on the student, so the two can never disagree:
 *
 *   role Trainee / STUDENT -> 'TRAINEE'
 *   role OJT/Intern        -> 'OJT'
 *
 * The mentor side is stored (`users.mentor_program`, added by
 * db/migrations/MENTOR_PROGRAM_SCOPING.sql). It is read defensively: on a
 * database that has not run that migration yet the column is simply absent and
 * every mentor falls back to 'OJT', which is exactly the old behaviour rather
 * than a crash.
 * ---------------------------------------------------------------------- */
export const MENTOR_PROGRAMS = ['TRAINEE', 'OJT'];

export const PROGRAM_LABELS = {
  TRAINEE: 'Trainee',
  OJT: 'OJT / Intern'
};

const roleKey = (value) => String(value ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');

export const studentProgramOf = (student) =>
  ['TRAINEE', 'STUDENT'].includes(roleKey(student?.role)) ? 'TRAINEE' : 'OJT';

export const mentorProgramOf = (mentor) =>
  roleKey(mentor?.mentorProgram ?? mentor?.mentor_program) === 'TRAINEE' ? 'TRAINEE' : 'OJT';

/** Change which program a mentor supervises. Admin-only RPC. */
export const setMentorProgram = async (mentorId, program) => {
  const client = requireClient();
  const { data, error } = await client.rpc('set_mentor_program', {
    p_mentor_id: mentorId,
    p_program: program
  });
  if (error) throw error;
  return data;
};

/** Every mentor account, newest last. Admin-only by RLS. */
export const listMentors = async () => {
  const client = requireClient();
  const { data, error } = await client
    .from('users')
    .select('*')
    .ilike('role', 'mentor')
    .order('full_name', { ascending: true });
  if (error) throw error;
  return mapRows(data);
};

/** Students currently assigned to one mentor. */
export const listMentorStudents = async (mentorId) => {
  if (!mentorId) return [];
  const client = requireClient();
  const { data, error } = await client
    .from('users')
    .select('*')
    .eq('mentor_id', mentorId)
    .order('full_name', { ascending: true });
  if (error) throw error;
  return mapRows(data);
};

/** Students with no mentor yet. */
export const listUnassignedStudents = async () => {
  const client = requireClient();
  const { data, error } = await client
    .from('users')
    .select('*')
    .is('mentor_id', null)
    .in('role', STUDENT_ROLE_VALUES)
    .order('full_name', { ascending: true });
  if (error) throw error;
  return mapRows(data);
};

/** Full supervision history for a mentor (open + closed assignments). */
export const listMentorAssignments = async (mentorId) => {
  if (!mentorId) return [];
  const client = requireClient();
  const { data, error } = await client
    .from('mentor_assignments')
    .select('*')
    .eq('mentor_id', mentorId)
    .order('assigned_at', { ascending: false });
  if (error) throw error;
  return mapRows(data);
};

/**
 * Assign or reassign a student.
 *
 * Delegates to the RPC so the previous assignment is closed and the new one is
 * opened in a single transaction - a client-side two-step would leave the
 * student briefly unassigned if the second write failed.
 */
export const assignStudentToMentor = async (studentId, mentorId, note = null) => {
  const client = requireClient();
  const { data, error } = await client.rpc('assign_student_to_mentor', {
    p_student_id: studentId,
    p_mentor_id: mentorId,
    p_note: note
  });
  if (error) throw error;
  return data;
};

/** Turn an existing account into a mentor. Admin-only RPC. */
export const promoteToMentor = async (userId, fullName = null) => {
  const client = requireClient();
  const { data, error } = await client.rpc('promote_to_mentor', {
    p_user_id: userId,
    p_full_name: fullName
  });
  if (error) throw error;
  return data;
};

/**
 * Create a mentor account end to end.
 *
 * Supabase Auth owns the password, so the account must be created through
 * `auth.signUp`.  That call is made on a throwaway client with no session
 * persistence: using the shared client would replace the signed-in admin's
 * session with the new mentor's.
 *
 * The new row is created by the `handle_new_user` trigger as a Trainee; the
 * admin RPC then promotes it to MENTOR.  If the project has "Confirm email"
 * switched on, the account still needs its address confirmed before the mentor
 * can sign in - the caller surfaces that as a warning rather than pretending
 * the account is ready.
 */
export const createMentorAccount = async ({ email, password, fullName }) => {
  const url = process.env.REACT_APP_SUPABASE_URL;
  const key = process.env.REACT_APP_SUPABASE_ANON_KEY
    || process.env.REACT_APP_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) throw new Error('Supabase is not configured.');

  const throwaway = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });

  const { data, error } = await throwaway.auth.signUp({
    email: String(email || '').trim().toLowerCase(),
    password,
    options: {
      data: {
        full_name: String(fullName || '').trim(),
        // The signup trigger only accepts Trainee / OJT-Intern. The promotion
        // below is what actually makes this account a mentor.
        requested_role: 'Trainee'
      }
    }
  });

  if (error) throw error;

  const userId = data?.user?.id;
  if (!userId) {
    throw new Error(
      'The account was not created. This usually means sign-ups are disabled in Supabase Auth settings.'
    );
  }

  await promoteToMentor(userId, fullName);

  return {
    userId,
    email: data.user.email,
    // A returned session means the address was confirmed automatically.
    needsEmailConfirmation: !data.session
  };
};

/* -------------------------------------------------------------------------
 * Supervision workload
 * ---------------------------------------------------------------------- */

const PENDING_ATTENDANCE = [
  'PENDING_CLOCK_IN',
  'PENDING_CLOCK_OUT',
  'PENDING_OUT',
  'PENDING_APPROVAL',
  'PENDING_REVIEW',
  'PENDING'
];

/**
 * Counts for the mentor dashboard, computed from the assigned students' rows.
 *
 * Everything is derived from real records - no number here is hardcoded. The
 * three "pending" counts come from one query each, scoped to the student ids,
 * so the dashboard stays a handful of requests regardless of cohort size.
 */
export const getMentorWorkload = async (mentorId) => {
  const students = await listMentorStudents(mentorId);
  const ids = students.map((student) => student.id).filter(Boolean);

  const empty = {
    students,
    totalStudents: students.length,
    ongoing: 0,
    completed: 0,
    behindSchedule: 0,
    pendingAttendance: 0,
    pendingReports: 0,
    pendingAbsences: 0,
    verifiedHours: 0,
    requiredHours: 0
  };

  if (ids.length === 0) return empty;

  const client = requireClient();

  const [attendanceResult, reportsResult, absenceResult] = await Promise.all([
    client.from('attendance_logs').select('id, user_id, status').in('user_id', ids),
    client.from('daily_reports').select('id, user_id, status').in('user_id', ids),
    client.from('absence_requests').select('id, user_id, status').in('user_id', ids)
  ]);

  // A missing table must not blank the whole dashboard; the counts degrade to 0.
  const attendance = attendanceResult.error ? [] : (attendanceResult.data || []);
  const reports = reportsResult.error ? [] : (reportsResult.data || []);
  const absences = absenceResult.error ? [] : (absenceResult.data || []);

  let ongoing = 0;
  let completed = 0;
  let behindSchedule = 0;
  let verifiedHours = 0;
  let requiredHours = 0;

  students.forEach((student) => {
    const required = Number(student.requiredHours ?? student.required_hours ?? 0);
    const rendered = Number(student.renderedHours ?? student.rendered_hours ?? 0);
    requiredHours += required;
    verifiedHours += rendered;

    const isComplete = required > 0 && rendered >= required;
    if (isComplete) completed += 1;
    else ongoing += 1;

    // "Behind schedule" is only meaningful once a target exists. A student with
    // no required hours is never flagged - there is nothing to be behind on.
    if (!isComplete && required > 0 && rendered < required * 0.5) {
      behindSchedule += 1;
    }
  });

  const pendingAttendance = attendance.filter(
    (row) => PENDING_ATTENDANCE.includes(normalizeStatus(row.status))
  ).length;

  const pendingReports = reports.filter(
    (row) => ['PENDING', 'PENDING_APPROVAL', 'SUBMITTED', 'UNDER_REVIEW'].includes(normalizeStatus(row.status))
  ).length;

  const pendingAbsences = absences.filter(
    (row) => !['ACCEPTED', 'REJECTED', 'NOTED'].includes(normalizeStatus(row.status))
  ).length;

  return {
    students,
    totalStudents: students.length,
    ongoing,
    completed,
    behindSchedule,
    pendingAttendance,
    pendingReports,
    pendingAbsences,
    verifiedHours: Math.round(verifiedHours * 100) / 100,
    requiredHours
  };
};

/** Progress percentage, guarded against a zero-hour target. */
export const studentProgress = (student) => {
  const required = Number(student?.requiredHours ?? student?.required_hours ?? 0);
  const rendered = Number(student?.renderedHours ?? student?.rendered_hours ?? 0);
  if (!required) return 0;
  return Math.max(0, Math.min(100, Math.round((rendered / required) * 100)));
};

/** "Pending" / "Ongoing" / "Completed" / "Graduated" from real columns. */
export const studentStage = (student) => {
  const status = normalizeStatus(student?.applicationStatus ?? student?.application_status);
  const required = Number(student?.requiredHours ?? student?.required_hours ?? 0);
  const rendered = Number(student?.renderedHours ?? student?.rendered_hours ?? 0);

  if (status === 'GRADUATED') return 'Graduated';
  if (required > 0 && rendered >= required) return 'Completed';
  if (['APPROVED', 'ACCEPTED', 'ACTIVE', 'ONGOING'].includes(status)) return 'Ongoing';
  if (!status) return 'Ongoing';
  return 'Pending';
};

export const describeStudent = studentName;

/* -------------------------------------------------------------------------
 * Single-student detail
 * ---------------------------------------------------------------------- */

const byNewestFirst = (a, b) => {
  const left = a.createdAt || a.created_at || a.reportDate || a.report_date || a.absenceDate || a.absence_date || '';
  const right = b.createdAt || b.created_at || b.reportDate || b.report_date || b.absenceDate || b.absence_date || '';
  return String(right).localeCompare(String(left));
};

/**
 * One assigned student.
 *
 * `.maybeSingle()` rather than `.single()`: RLS returns zero rows for a student
 * who is not assigned to this mentor, and that is a normal "not found" for the
 * page, not an exception to swallow.
 */
export const getMentorStudent = async (studentId) => {
  if (!studentId) return null;
  const client = requireClient();
  const { data, error } = await client
    .from('users')
    .select('*')
    .eq('id', studentId)
    .maybeSingle();
  if (error) throw error;
  return data ? toCamelCase(data) : null;
};

export const getStudentAttendance = async (studentId) => {  if (!studentId) return [];
  const client = requireClient();
  const { data, error } = await client
    .from('attendance_logs')
    .select('*')
    .eq('user_id', studentId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return mapRows(data).sort(byNewestFirst);
};

export const getStudentReports = async (studentId) => {
  if (!studentId) return [];
  const client = requireClient();
  const { data, error } = await client
    .from('daily_reports')
    .select('*')
    .eq('user_id', studentId)
    .order('report_date', { ascending: false });
  if (error) throw error;
  return mapRows(data).sort(byNewestFirst);
};

/**
 * Supervision history for one mentor, with student names resolved.
 *
 * Closed assignments are the point: a reassigned or graduated student must
 * still appear under the mentor who supervised them.  Two queries - the
 * assignment rows, then the names for every student id they mention - rather
 * than one per row.
 */
export const getMentorHistory = async (mentorId) => {
  if (!mentorId) return [];
  const client = requireClient();

  const { data, error } = await client
    .from('mentor_assignments')
    .select('*')
    .eq('mentor_id', mentorId)
    .order('assigned_at', { ascending: false });
  if (error) throw error;

  const rows = mapRows(data);
  const ids = Array.from(new Set(rows.map((row) => row.studentId).filter(Boolean)));
  if (ids.length === 0) return [];

  const { data: people, error: peopleError } = await client
    .from('users')
    .select('id, full_name, email, role, required_hours, rendered_hours')
    .in('id', ids);
  if (peopleError) throw peopleError;

  const byId = new Map(mapRows(people).map((person) => [person.id, person]));

  return rows.map((row) => ({
    ...row,
    student: byId.get(row.studentId) || null
  }));
};

/* -------------------------------------------------------------------------
 * Approval queues
 * ---------------------------------------------------------------------- */

/** Ids of the students currently assigned to this mentor. */
const mentorStudentIds = async (mentorId) => {
  const students = await listMentorStudents(mentorId);
  return students.map((student) => student.id).filter(Boolean);
};

const fetchScoped = async (table, ids, orderColumn) => {
  if (ids.length === 0) return [];
  const client = requireClient();
  const { data, error } = await client
    .from(table)
    .select('*')
    .in('user_id', ids)
    .order(orderColumn, { ascending: false });
  if (error) throw error;
  return mapRows(data);
};

export const listMentorApplications = async (mentorId) => {
  const ids = await mentorStudentIds(mentorId);
  if (ids.length === 0) return [];
  const client = requireClient();
  const { data, error } = await client
    .from('applications')
    .select('*')
    .in('user_id', ids)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return mapRows(data);
};

export const listMentorAttendance = async (mentorId) => {
  const ids = await mentorStudentIds(mentorId);
  return fetchScoped('attendance_logs', ids, 'created_at');
};

export const listMentorAbsences = async (mentorId) => {
  const ids = await mentorStudentIds(mentorId);
  return fetchScoped('absence_requests', ids, 'absence_date');
};

export const listMentorReports = async (mentorId) => {
  const ids = await mentorStudentIds(mentorId);
  return fetchScoped('daily_reports', ids, 'report_date');
};

/** OT / extension requests filed by assigned students. */
export const listMentorOtRequests = async (mentorId) => {
  const ids = await mentorStudentIds(mentorId);
  return fetchScoped('ot_requests', ids, 'created_at');
};

/** Certificates issued to assigned students. */
export const listMentorCertificates = async (mentorId) => {
  const ids = await mentorStudentIds(mentorId);
  if (ids.length === 0) return [];
  const client = requireClient();
  const { data, error } = await client
    .from('certificates')
    .select('*')
    .in('student_id', ids)
    .order('issue_date', { ascending: false });
  if (error) throw error;
  return mapRows(data);
};

/** OJT / internship records of assigned students (used by the printable DTR). */
export const listMentorOjtRecords = async (mentorId) => {
  const ids = await mentorStudentIds(mentorId);
  if (ids.length === 0) return [];
  const client = requireClient();
  const { data, error } = await client
    .from('ojt_records')
    .select('*')
    .in('student_id', ids);
  if (error) throw error;
  return mapRows(data);
};

/**
 * Published postings, readable by every signed-in user.
 *
 * Used by the mentor's OJT Posts board and by the printable DTR's
 * "Building / Office" column.  The RLS policy only exposes PUBLISHED postings
 * whose deadline has not passed, so a closed posting simply is not here.
 */
export const listMentorOpportunities = async () => {
  const client = requireClient();
  const { data, error } = await client
    .from('opportunities')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return mapRows(data);
};

/**
 * Postings their students have applied to.
 *
 * A mentor does not create postings; they monitor where their students applied.
 * The listing itself is read from `opportunities`, the application counts come
 * from the already-scoped `listMentorApplications` result.
 */
export const listMentorPostings = async (mentorId) => {
  const [applications, students, postings] = await Promise.all([
    listMentorApplications(mentorId),
    listMentorStudents(mentorId),
    listMentorOpportunities()
  ]);

  const nameOf = buildStudentNameMap(students);

  return postings.map((posting) => {
    const mine = applications.filter((application) => application.opportunityId === posting.id);
    return {
      ...posting,
      applicantCount: mine.length,
      applicants: mine.map((application) => ({
        id: application.id,
        status: application.status,
        studentName: nameOf.get(application.userId) || 'Student'
      }))
    };
  });
};

/* -------------------------------------------------------------------------
 * Admin monitoring
 * ---------------------------------------------------------------------- */

/**
 * One pass over the roster, grouped by mentor.
 *
 * The admin list needs "how many students / how many pending" for every mentor.
 * Calling getMentorWorkload() per mentor would issue five queries per row, so
 * this reads the four tables once and groups in memory instead.  At this
 * project's scale (tens of accounts) that is one round trip, not N.
 */
export const getMentorOverview = async () => {
  const client = requireClient();

  const [usersResult, attendanceResult, reportsResult, absenceResult, assignmentResult] = await Promise.all([
    client.from('users').select('*'),
    client.from('attendance_logs').select('id, user_id, status'),
    client.from('daily_reports').select('id, user_id, status'),
    client.from('absence_requests').select('id, user_id, status'),
    client.from('mentor_assignments').select('*')
  ]);

  if (usersResult.error) throw usersResult.error;

  const users = mapRows(usersResult.data);
  const attendance = attendanceResult.error ? [] : (attendanceResult.data || []);
  const reports = reportsResult.error ? [] : (reportsResult.data || []);
  const absences = absenceResult.error ? [] : (absenceResult.data || []);
  const assignments = assignmentResult.error ? [] : mapRows(assignmentResult.data);

  const mentors = users.filter((user) => normalizeStatus(user.role) === 'MENTOR');
  const students = users.filter((user) => ['TRAINEE', 'OJT/INTERN', 'STUDENT'].includes(normalizeStatus(user.role)));

  const pendingByStudent = new Map();
  const bump = (userId, key) => {
    if (!userId) return;
    const entry = pendingByStudent.get(userId) || { attendance: 0, reports: 0, absences: 0 };
    entry[key] += 1;
    pendingByStudent.set(userId, entry);
  };

  attendance.forEach((row) => {
    if (PENDING_ATTENDANCE.includes(normalizeStatus(row.status))) bump(row.user_id, 'attendance');
  });
  reports.forEach((row) => {
    if (['PENDING', 'PENDING_APPROVAL', 'SUBMITTED', 'UNDER_REVIEW'].includes(normalizeStatus(row.status))) bump(row.user_id, 'reports');
  });
  absences.forEach((row) => {
    if (!['ACCEPTED', 'REJECTED', 'NOTED'].includes(normalizeStatus(row.status))) bump(row.user_id, 'absences');
  });

  const historyCount = new Map();
  assignments.forEach((row) => {
    historyCount.set(row.mentorId, (historyCount.get(row.mentorId) || 0) + 1);
  });

  const rows = mentors.map((mentor) => {
    const own = students.filter((student) => student.mentorId === mentor.id);
    let pending = 0;
    let verifiedHours = 0;
    let requiredHours = 0;
    let completed = 0;

    own.forEach((student) => {
      const counts = pendingByStudent.get(student.id);
      if (counts) pending += counts.attendance + counts.reports + counts.absences;

      const required = Number(student.requiredHours ?? 0);
      const rendered = Number(student.renderedHours ?? 0);
      requiredHours += required;
      verifiedHours += rendered;
      if (required > 0 && rendered >= required) completed += 1;
    });

    return {
      ...mentor,
      studentCount: own.length,
      ongoing: own.length - completed,
      completed,
      pending,
      verifiedHours: Math.round(verifiedHours * 100) / 100,
      requiredHours,
      historyCount: historyCount.get(mentor.id) || 0
    };
  });

  return {
    mentors: rows,
    unassigned: students.filter((student) => !student.mentorId)
  };
};

/** Lookup table so a queue row can show a name instead of a uuid. */export const buildStudentNameMap = (students) => {
  const map = new Map();
  (students || []).forEach((student) => {
    map.set(student.id, student.fullName || student.email || 'Student');
  });
  return map;
};

export const getStudentAbsences = async (studentId) => {  if (!studentId) return [];
  const client = requireClient();
  const { data, error } = await client
    .from('absence_requests')
    .select('*')
    .eq('user_id', studentId)
    .order('absence_date', { ascending: false });
  if (error) throw error;
  return mapRows(data).sort(byNewestFirst);
};
