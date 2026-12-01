import { createClient } from '@supabase/supabase-js';
import { supabase, toCamelCase } from '../config/supabase';
import { normalizeStatus, resolveUserName } from './supabaseService';
import { validatePassword } from '../utils/password';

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

/**
 * The departments a mentor can be assigned to.
 *
 * These mirror the areas the foundation actually runs - the Dream Academy units
 * plus the office functions - so the picker says something true about the
 * organisation rather than offering a generic corporate list. The value is
 * stored verbatim in `users.department`, and the SQL assignment script in
 * db/patches/ASSIGN_MENTORS_AND_STUDENTS.sql matches on these exact strings.
 */
export const MENTOR_DEPARTMENTS = [
  'Administration',
  'Community Development',
  'Digital Media',
  'Education / Training',
  'Finance',
  'Graphic Design',
  'Human Resources',
  'IT Department',
  'Marketing',
  'Operations',
  'Research'
];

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

/**
 * "Web Development, Database Management" -> ["Web Development", "Database Management"].
 *
 * The field is a comma-separated box in the UI and a text[] in the database, so
 * the conversion lives in one place. Blanks are dropped rather than stored as
 * empty strings, which would render as stray commas on the profile.
 */
export const normaliseExpertise = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
};

/** The readable form of the same list, for display. */
export const formatExpertise = (value) => normaliseExpertise(value).join(', ');

/**
 * Save a mentor's department, major/specialization and expertise.
 *
 * Written through the ordinary `users` update rather than an RPC: these are
 * descriptive profile fields with no invariants to enforce, and the row-level
 * policy already restricts a users update to an administrator or the account
 * holder.
 *
 * The one thing the policy cannot do is grant a column. `users` has a
 * column-level UPDATE grant rather than a table-level one, so a column added
 * after that grant was written is refused with 42501 before RLS is even
 * consulted - which is what "permission denied for table users" means here, and
 * it is not a row the administrator is barred from. The message below says
 * which file fixes it instead of leaving that guess to whoever is holding the
 * screen.
 */
export const updateMentorProfile = async (mentorId, { department, specialization, expertise } = {}) => {
  if (!mentorId) throw new Error('Missing mentor reference.');
  const client = requireClient();

  const payload = {};
  if (department !== undefined) payload.department = department ? String(department).trim() : null;
  if (specialization !== undefined) {
    payload.specialization = specialization ? String(specialization).trim() : null;
  }
  if (expertise !== undefined) payload.expertise = normaliseExpertise(expertise);

  if (Object.keys(payload).length === 0) return null;

  const { data, error } = await client
    .from('users')
    .update(payload)
    .eq('id', mentorId)
    .select('id, full_name, email, department, specialization, expertise, mentor_program')
    .single();

  if (error) {
    if (error.code === '42501') {
      throw new Error(
        'The database does not allow this account to edit the mentor profile fields yet. '
        + 'Run db/migrations/GRANT_MENTOR_PROFILE_COLUMNS.sql in the Supabase SQL Editor, then save again.'
      );
    }
    throw error;
  }
  return toCamelCase(data);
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

/**
 * Students currently assigned to one mentor.
 *
 * The role filter is not cosmetic. `users.mentor_id` is a plain foreign key to
 * `users`, so anything with a mentor_id came back here - including an ADMIN
 * account or a second MENTOR that had been pointed at this mentor by mistake.
 * Those rows then counted towards the mentor's roster, their pending queues and
 * their hours, which is how a dashboard stops matching the records it claims to
 * describe. Only the two student programmes are supervision targets.
 *
 * Deliberately NOT filtered on `is_active`: a deactivated student still belongs
 * to the mentor who supervised them, and hiding the row would make their
 * history - and any pending review - disappear without explanation. The UI
 * marks them as disabled instead.
 */
export const listMentorStudents = async (mentorId) => {
  if (!mentorId) return [];
  const client = requireClient();
  const { data, error } = await client
    .from('users')
    .select('*')
    .eq('mentor_id', mentorId)
    .in('role', STUDENT_ROLE_VALUES)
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
 * admin RPC then promotes it to MENTOR, and a second RPC marks it as still on
 * an administrator-issued password so the portal routes it to the
 * change-password screen on first sign-in.
 *
 * Three things this function refuses to do:
 *
 *   1. **Create a second account for an email that already exists.** Supabase
 *      does not always report that as an error - with email confirmation on it
 *      returns a stub user with an empty `identities` array, so a naive caller
 *      sees "success" and then promotes an id that belongs to nobody. That case
 *      is detected explicitly below.
 *   2. **Pretend the account is usable when the address is unconfirmed.** If
 *      the project has "Confirm email" switched on, the account still needs its
 *      inbox link before the mentor can sign in. The caller surfaces that as a
 *      warning rather than reporting a ready account.
 *   3. **Leave a half-built account behind.** If the promotion fails, the error
 *      is re-thrown with the address named, so the admin knows exactly which
 *      account to look at instead of seeing a generic failure.
 */
export const createMentorAccount = async ({
  email, password, fullName, department, specialization, expertise
} = {}) => {
  const url = process.env.REACT_APP_SUPABASE_URL;
  const key = process.env.REACT_APP_SUPABASE_ANON_KEY
    || process.env.REACT_APP_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) throw new Error('Supabase is not configured.');

  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(fullName || '').trim();

  // Validation lives here as well as in the form: this function is the only
  // door to account creation, and a future caller must not be able to skip it.
  if (!cleanName) throw new Error('The mentor\u2019s full name is required.');
  if (!cleanEmail) throw new Error('The mentor\u2019s email address is required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('That does not look like a valid email address.');
  }
  const strength = validatePassword(password);
  if (!strength.valid) throw new Error(strength.message);

  const throwaway = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });

  // Where the confirmation link lands. `/auth/confirm` already handles
  // `type=email` and forwards to /login, which is where the mentor signs in
  // with the password the admin gave them.
  const siteUrl = (
    process.env.REACT_APP_SITE_URL
    || (typeof window !== 'undefined' ? window.location.origin : '')
  ).replace(/\/$/, '');

  const { data, error } = await throwaway.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: {
        full_name: cleanName,
        // The signup trigger only accepts Trainee / OJT-Intern. The promotion
        // below is what actually makes this account a mentor.
        requested_role: 'Trainee'
      },
      ...(siteUrl ? { emailRedirectTo: `${siteUrl}/auth/confirm` } : {})
    }
  });

  if (error) {
    if (isDuplicateEmailError(error)) {
      throw new Error(`An account already exists for ${cleanEmail}. Use a different email address, or reset the existing account\u2019s password instead.`);
    }
    throw error;
  }

  const userId = data?.user?.id;
  if (!userId) {
    throw new Error(
      'The account was not created. This usually means sign-ups are disabled in Supabase Auth settings.'
    );
  }

  // Supabase obfuscates an existing address by returning a user record with no
  // identities instead of an error. Promoting that id would either fail or,
  // worse, quietly re-role an account that already belonged to someone.
  if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error(`An account already exists for ${cleanEmail}. Use a different email address.`);
  }

  try {
    await promoteToMentor(userId, cleanName);
  } catch (promotionError) {
    throw new Error(
      `The sign-in for ${cleanEmail} was created, but it could not be made a mentor: `
      + `${promotionError.message || 'unknown error'}. `
      + 'Run db/migrations/MENTOR_ROLE_MIGRATION.sql, then promote the account from the mentor list.'
    );
  }

  // A mentor is always created with a temporary password, so the flag is part
  // of creation rather than an optional extra. If this RPC is missing the
  // account still works - it simply is not forced through the change screen.
  let mustChangePassword = false;
  try {
    await requirePasswordChange(userId);
    mustChangePassword = true;
  } catch (flagError) {
    console.warn('[mentor] could not flag the temporary password', flagError);
  }

  // Department and expertise are descriptive, so a failure here must not fail
  // the account - the mentor can be completed from the roster afterwards, and
  // the caller is told so rather than left guessing why the columns are empty.
  let profileSaved = false;
  if (department || specialization || expertise) {
    try {
      await updateMentorProfile(userId, { department, specialization, expertise });
      profileSaved = true;
    } catch (profileError) {
      console.warn('[mentor] account created but the profile fields were not saved', profileError);
    }
  }

  return {
    userId,
    email: data.user.email || cleanEmail,
    // A returned session means the address was confirmed automatically.
    needsEmailConfirmation: !data.session,
    mustChangePassword,
    profileSaved
  };
};

/** True for the several shapes Supabase uses to say "that email is taken". */
function isDuplicateEmailError(error) {
  const code = String(error?.code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  return (
    code === 'email_exists'
    || code === 'user_already_exists'
    || message.includes('already registered')
    || message.includes('already been registered')
    || message.includes('already exists')
  );
}

/**
 * Mark an account as still using an administrator-issued password.
 *
 * Admin-only in the database (`hyt_require_password_change` checks
 * is_hyt_admin()), so this is safe to expose to the admin screen and useless
 * anywhere else.
 */
export async function requirePasswordChange(userId) {
  const client = requireClient();
  const { data, error } = await client.rpc('hyt_require_password_change', {
    p_user_id: userId
  });
  if (error) throw error;
  return data;
}

/** Clear the caller's own flag. Called only after the password has changed. */
export async function clearPasswordChangeRequired() {
  const client = requireClient();
  const { data, error } = await client.rpc('hyt_clear_must_change_password');
  if (error) throw error;
  return data;
}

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

/**
 * Lookup table so a queue row can show a name instead of a uuid.
 *
 * Uses the same resolver as the admin queues (`resolveUserName`) instead of its
 * own `fullName || email` chain: a student with a first/last name but no
 * composed `full_name` used to read "juan.santos" here and "Juan Santos" on the
 * admin's OT Approvals screen, for the same request.
 */
export const buildStudentNameMap = (students) => {
  const map = new Map();
  (students || []).forEach((student) => {
    if (!student?.id) return;
    map.set(student.id, resolveUserName(student));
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
