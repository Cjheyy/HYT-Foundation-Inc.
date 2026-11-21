import { clearPersistedSession, supabase, toCamelCase, toSnakeCase } from '../config/supabase';
import { toast } from 'react-toastify';
import { isApprovedAccountStatus, isPendingApplicationStatus, normalizeRole, normalizeStatus, SAFE_USER_COLUMNS } from './supabaseService';
import { validatePassword } from '../utils/password';

const AUTH_MARKER_KEY = 'hyt.auth.last-user-id';

const requireSupabase = () => {
  if (!supabase) {
    throw new Error('Supabase is not configured. Check your environment variables.');
  }
  return supabase;
};

const rememberUser = (userId) => {
  try {
    if (userId) localStorage.setItem(AUTH_MARKER_KEY, userId);
    else localStorage.removeItem(AUTH_MARKER_KEY);
  } catch (error) {
    // Storage can be disabled in private browsing; Supabase's own storage
    // remains the source of truth in that case.
    console.warn('Unable to synchronize auth marker.', error);
  }
};

export const isAdminAccount = (user) => normalizeRole(user?.role) === 'ADMIN';

export const isPendingAccount = (user) => {
  if (!user || isAdminAccount(user)) return false;
  const status = normalizeStatus(user.applicationStatus ?? user.application_status);
  return ['PENDING', 'PENDING_APPROVAL', 'PENDING_APPLICATION', 'SUBMITTED', 'APPLIED']
    .includes(status) || (
      user.isActive === false &&
      !isApprovedAccountStatus(status) &&
      !['REJECTED', 'DECLINED', 'DENIED'].includes(status)
    );
};

export const isRejectedAccount = (user) => {
  const status = normalizeStatus(user?.applicationStatus ?? user?.application_status);
  return ['REJECTED', 'DECLINED', 'DENIED'].includes(status);
};

/**
 * An account an administrator has switched off.
 *
 * `is_active = false` has meant two different things over the life of this
 * schema, and conflating them caused both bugs at once:
 *
 *   1. **The old registration default.**  `register()` used to write
 *      `is_active: false` into the sign-up metadata for every single account,
 *      so a brand-new, never-reviewed trainee was "inactive" from the moment
 *      they existed.  That was never a deactivation - it was a placeholder -
 *      and treating it as one locked out everyone who had just signed up.
 *   2. **A real deactivation.**  An administrator decides a trainee has left
 *      and switches the account off.  That person must not be able to sign in.
 *
 * Registration no longer writes (1), so from now on `is_active = false` only
 * arrives from (2).  For the rows that already exist, the two are told apart by
 * the application status: an account still waiting for its first review was
 * caught by (1) and is allowed in; anything else that is switched off is a
 * genuine deactivation.
 */
export const isDeactivatedAccount = (user) => {
  if (!user || isAdminAccount(user)) return false;
  if (user.isActive !== false && user.is_active !== false) return false;
  const status = normalizeStatus(user.applicationStatus ?? user.application_status);
  // Never reviewed yet -> the legacy placeholder, not a deactivation.
  if (isPendingApplicationStatus(status)) return false;
  return true;
};

export const isAccountApproved = (user) => {
  if (!user) return false;
  if (isAdminAccount(user)) return true;
  if (isRejectedAccount(user)) return false;

  // Deactivation is checked BEFORE the pending shortcut below.  Otherwise an
  // account that an administrator switched off while its application status
  // still read PENDING_APPROVAL walked straight past the gate - the pending
  // branch returned true and the is_active check was never reached.
  if (isDeactivatedAccount(user)) return false;

  // Direct login flow: newly registered Trainees and OJT applicants may sign
  // in immediately. Admin approval is enforced when applying for an OJT
  // Posting or Program, and when clocking in - not at login.
  const status = normalizeStatus(user.applicationStatus ?? user.application_status);
  if (['PENDING', 'PENDING_APPROVAL', 'PENDING_APPLICATION', 'SUBMITTED', 'APPLIED'].includes(status)) {
    return true;
  }

  // Fail closed for unknown states without an approved status.
  if (!status) return Boolean(user.isActive !== false);
  return isApprovedAccountStatus(status);
};

const roleForAccountType = (accountType) => {
  if (accountType === 'ojt-student' || accountType === 'ojt_student' || accountType === 'OJT/Intern') {
    return 'OJT/Intern';
  }
  return 'Trainee';
};

const makeAuthError = (message, code) => {
  const error = new Error(message);
  error.code = code;
  return error;
};

const isMissingProfileError = (error) => {
  const code = String(error?.code || '');
  const message = String(error?.message || '').toLowerCase();
  return code === 'PGRST116' || code === '404' || message.includes('no rows') || message.includes('not found');
};

/**
 * End the Supabase session and confirm it is really gone.  `signOut()` resolves
 * with `{ error }` and the SDK can keep the stored session when the read fails,
 * so a best-effort call is not enough for a logout the UI reports as success.
 */
const endSession = async (client) => {
  let failure = null;
  try {
    const { error } = await client.auth.signOut();
    if (error) failure = error;
  } catch (error) {
    failure = error;
  }

  const readSession = async () => {
    try {
      const { data } = await client.auth.getSession();
      return data?.session || null;
    } catch (error) {
      return null;
    }
  };

  let remaining = await readSession();
  if (remaining) {
    // Offline or transient failure: drop the local token so a reload cannot
    // restore the session, then verify again.
    clearPersistedSession();
    remaining = await readSession();
  }

  return { failure, remaining };
};

// ==========================================================================
// Registration
// ==========================================================================

/**
 * Register a trainee.  New accounts can log in directly; admin approval is
 * enforced when the user applies for an OJT Posting or Program.
 */
export async function register(userData) {
  try {
    const client = requireSupabase();
    const email = String(userData.email || '').trim().toLowerCase();
    if (!email) throw new Error('Email is required.');

    // This is only a UX optimization.  Supabase Auth remains authoritative
    // and prevents duplicate accounts even when the public profile is hidden
    // by RLS.
    try {
      const { data: existingUser } = await client
        .from('users')
        .select('id')
        .eq('email', email)
        .maybeSingle();
      if (existingUser) throw makeAuthError('Email already registered.', 'EMAIL_EXISTS');
    } catch (error) {
      if (error.code === 'EMAIL_EXISTS') throw error;
      // An anon request may not be allowed to read public.users.  Continue to
      // signUp and surface the authoritative Auth error if it is a duplicate.
    }

    const role = roleForAccountType(userData.accountType);
    const metadata = {
      full_name: userData.fullName,
      first_name: userData.firstName,
      last_name: userData.lastName,
      student_id: userData.studentId || null,
      requested_role: role,
      // Kept for compatibility with the existing profile trigger.  The SQL
      // trigger only permits Trainee/OJT-Intern; ADMIN is never accepted from
      // user metadata.
      role,
      account_type: userData.accountType,
      school: userData.school || null,
      course: userData.course || null,
      year_level: userData.yearLevel || null,
      birthday: userData.birthday || null,
      age: userData.age ? Number(userData.age) : null,
      address: userData.address || null,
      contact_number: userData.contactNumber || null,
      required_hours: Number(userData.requiredHours) || 0,
      rendered_hours: 0,
      application_status: 'PENDING_APPROVAL',
      // `is_active` is the administrator's switch, not a "not reviewed yet"
      // placeholder.  Writing false here made every new account show as
      // Inactive in the Students table and needed a manual activation nobody
      // asked for.  New accounts are active; an administrator deactivates one
      // deliberately, and only then does it stop signing in.
      is_active: true
    };

    // The confirmation link must land on /login: a confirmed account is still
    // pending approval and ProtectedRoute refuses portal access.
    const siteUrl = (process.env.REACT_APP_SITE_URL || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/$/, '');
    const redirectTo = siteUrl ? `${siteUrl}/login` : undefined;
    const { data: authData, error: authError } = await client.auth.signUp({
      email,
      password: userData.password,
      options: {
        data: metadata,
        ...(redirectTo ? { emailRedirectTo: redirectTo } : {})
      }
    });

    if (authError) throw authError;

    // When email confirmation is disabled Supabase returns a session.  The
    // SECURITY DEFINER auth trigger has already created the profile.
    // Destroy the temporary session so the signup form can redirect to login
    // where the user signs in directly into their dashboard.
    if (authData.session) {
      const { error: signOutError } = await client.auth.signOut();
      if (signOutError) throw makeAuthError('Registration completed, but the temporary session could not be closed. Please contact support.', 'REGISTRATION_SESSION_CLEANUP_FAILED');
    }

    rememberUser(null);
    return {
      user: authData.user,
      needsEmailConfirmation: !authData.session,
      pendingApproval: true
    };
  } catch (error) {
    console.error('Registration error:', error);
    if (error.code === 'EMAIL_EXISTS') toast.error('Email already registered.');
    throw error;
  }
}

// ==========================================================================
// Email verification
// ==========================================================================

/**
 * Supabase reports an unconfirmed address through two different surfaces
 * depending on version: a `code` of `email_not_confirmed` on the error, or a
 * plain 400 whose message says so. Both are matched here.
 */
export const isEmailNotConfirmedError = (error) => {
  const code = String(error?.code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  return (
    code === 'email_not_confirmed'
    || message.includes('email not confirmed')
    || message.includes('email not verified')
  );
};

/**
 * Send the confirmation link again.
 *
 * Supabase rate-limits this per address (one every 60 s by default), so the
 * caller is expected to disable its own button for a while after a success -
 * and the rate-limit failure is translated into the same sentence the user
 * would get from any other attempt, rather than a raw SDK string.
 */
export async function resendVerificationEmail(email) {
  const client = requireSupabase();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) throw makeAuthError('Enter the email address to resend to.', 'EMAIL_REQUIRED');

  const siteUrl = (
    process.env.REACT_APP_SITE_URL
    || (typeof window !== 'undefined' ? window.location.origin : '')
  ).replace(/\/$/, '');

  const { error } = await client.auth.resend({
    type: 'signup',
    email: cleanEmail,
    options: siteUrl ? { emailRedirectTo: `${siteUrl}/auth/confirm` } : undefined
  });

  if (error) {
    const code = String(error.code || '').toLowerCase();
    if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit'
      || /rate limit|too many/i.test(String(error.message || ''))) {
      throw makeAuthError(
        'A confirmation email was sent moments ago. Wait a minute before asking for another.',
        'EMAIL_RATE_LIMITED'
      );
    }
    if (isEmailNotConfirmedError(error)) {
      // Already confirmed - nothing to resend, and nothing is wrong.
      return { alreadyConfirmed: true };
    }
    throw error;
  }

  return { sent: true };
}

// ==========================================================================
// Forced password change
// ==========================================================================

/**
 * Replace an administrator-issued password with the account holder's own.
 *
 * Order matters: Supabase must accept the new password BEFORE the local flag is
 * cleared. If `updateUser` fails - too weak, reused, offline - the flag stays
 * set and the portal keeps the user on the change-password screen. Clearing it
 * first would let a failed change look like a completed one.
 *
 * The clear is a best-effort second step. A missing RPC (migration not run)
 * must not fail a password that really did change; it only means the nag screen
 * will appear once more, which is the safe direction to fail in.
 */
export async function changeInitialPassword(newPassword) {
  const client = requireSupabase();
  const strength = validatePassword(newPassword);
  if (!strength.valid) throw makeAuthError(strength.message, 'WEAK_PASSWORD');

  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) throw error;

  let flagCleared = false;
  try {
    const { error: clearError } = await client.rpc('hyt_clear_must_change_password');
    flagCleared = !clearError;
    if (clearError) console.warn('[auth] password changed but the flag was not cleared', clearError);
  } catch (clearError) {
    console.warn('[auth] password changed but the flag was not cleared', clearError);
  }

  return { flagCleared };
}

// ==========================================================================
// Login and account approval gate
// ==========================================================================

export async function login(email, password, selectedAccountType = null) {
  const client = requireSupabase();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const { data: authData, error: authError } = await client.auth.signInWithPassword({
    email: cleanEmail,
    password
  });

  if (authError) {
    // An unconfirmed address is NOT a wrong password, and telling a mentor
    // "invalid email or password" when the real problem is an inbox they never
    // opened sends them to the admin for a password reset that cannot help.
    // The caller renders a resend button off this code.
    if (isEmailNotConfirmedError(authError)) {
      const error = makeAuthError(
        'This account has not confirmed its email address yet. Open the confirmation link we sent to '
        + `${cleanEmail}, then sign in. If it never arrived, you can send it again.`,
        'EMAIL_NOT_CONFIRMED'
      );
      error.email = cleanEmail;
      toast.error('Confirm your email address before signing in.');
      throw error;
    }

    toast.error('Invalid email or password');
    throw authError;
  }

  try {
    let profileResult = await client
      .from('users')
      .select(SAFE_USER_COLUMNS)
      .eq('id', authData.user.id)
      .maybeSingle();
    if (profileResult.error) {
      profileResult = await client.from('users').select('*').eq('id', authData.user.id).maybeSingle();
    }
    const profile = profileResult.data;
    const profileError = profileResult.error;

    if (profileError && !isMissingProfileError(profileError)) {
      // An explicit credential attempt must never leave a half-validated
      // session behind.  Token refresh is handled separately by the provider.
      await endSession(client);
      rememberUser(null);
      const error = makeAuthError('We could not verify your account right now. Please try again.', 'PROFILE_READ_ERROR');
      toast.error(error.message);
      throw error;
    }
    if (!profile) {
      await endSession(client);
      rememberUser(null);
      const error = makeAuthError('Your account profile is incomplete. Please contact HYT support.', 'PROFILE_MISSING');
      toast.error(error.message);
      throw error;
    }

    const user = toCamelCase(profile);
    // Direct login: pending accounts are allowed. Only rejected or
    // admin-deactivated accounts are blocked here.
    if (isRejectedAccount(user)) {
      await endSession(client);
      rememberUser(null);
      const error = makeAuthError(
        'Your application was not approved. Please contact HYT support for more information.',
        'APPLICATION_REJECTED'
      );
      toast.error(error.message);
      throw error;
    }
    if (!isAccountApproved(user)) {
      await endSession(client);
      rememberUser(null);
      // A switched-off account gets its own message.  "Your account is not
      // active yet" invited the trainee to keep retrying; a deactivated account
      // will never become active on its own, so the only way forward is to ask.
      const error = isDeactivatedAccount(user)
        ? makeAuthError(
          'Your account has been deactivated. Please contact an administrator to have it restored.',
          'ACCOUNT_DEACTIVATED'
        )
        : makeAuthError('Your account is not active yet. Please contact HYT support.', 'ACCOUNT_INACTIVE');
      toast.error(error.message);
      throw error;
    }

    // Administrators and mentors do not pick an account type: their role is
    // decided by the account itself, not by the sign-in form.  A mentor is
    // created by an admin, never self-registered, so there is no account-type
    // choice to match and the check below would reject every mentor login.
    if (isAdminAccount(user) || normalizeRole(user.role) === 'MENTOR') {
      await client
        .from('users')
        .update({ last_login: new Date().toISOString() })
        .eq('id', user.id);
      rememberUser(user.id);
      return user;
    }

    // The account type is required for everyone except admins (handled above).
    // It is the student's declaration of which portal they belong to, and it
    // must match the role stored on their profile - otherwise a Trainee could
    // sign into the OJT portal, or vice versa.
    if (!selectedAccountType) {
      await endSession(client);
      rememberUser(null);
      const error = makeAuthError(
        'Please choose whether you are signing in as an OJT Student or a Trainee.',
        'ACCOUNT_TYPE_REQUIRED'
      );
      toast.error(error.message);
      throw error;
    }

    const expectedRole = roleForAccountType(selectedAccountType);
    if (normalizeRole(user.role) !== normalizeRole(expectedRole)) {
      await endSession(client);
      rememberUser(null);
      const roleLabel = normalizeRole(user.role) === 'OJT/INTERN' ? 'OJT Student' : 'Trainee';
      const error = makeAuthError(`Please select the ${roleLabel} account type to log in.`, 'ROLE_MISMATCH');
      toast.error(`Access Denied! ${error.message}`);
      throw error;
    }

    await client
      .from('users')
      .update({ last_login: new Date().toISOString() })
      .eq('id', user.id);
    rememberUser(user.id);
    return user;
  } catch (error) {
    if (!['PENDING_APPROVAL', 'APPLICATION_REJECTED', 'ACCOUNT_INACTIVE', 'ACCOUNT_DEACTIVATED', 'ROLE_MISMATCH', 'ACCOUNT_TYPE_REQUIRED', 'PROFILE_READ_ERROR'].includes(error.code)) {
      // Do not turn a network/profile read failure into a false successful
      // login.  Supabase has already invalidated the local session where
      // appropriate; the caller will show the useful error.
      console.error('Login profile validation error:', error);
    }
    throw error;
  }
}

// ==========================================================================
// Session/logout/profile helpers
// ==========================================================================

export async function logout() {
  const client = supabase;
  let failure = null;
  let forced = false;

  if (client) {
    const result = await endSession(client);
    failure = result.failure;
    forced = Boolean(failure);
    if (result.remaining) {
      failure = makeAuthError(
        'We could not end your session. Please clear your browser data and try again.',
        'LOGOUT_FAILED'
      );
    }
  } else {
    clearPersistedSession();
  }

  rememberUser(null);

  if (failure) throw failure;
  toast.info('Logged out successfully');
  return { success: true, forced };
}

export async function getCurrentUser() {
  const client = requireSupabase();
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user) return null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    let profileResult = await client
      .from('users')
      .select(SAFE_USER_COLUMNS)
      .eq('id', data.user.id)
      .maybeSingle();
    if (profileResult.error) {
      profileResult = await client.from('users').select('*').eq('id', data.user.id).maybeSingle();
    }
    if (!profileResult.error && profileResult.data) return toCamelCase(profileResult.data);
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}

export async function updateProfile(userId, updates) {
  const client = requireSupabase();
  const allowed = {
    fullName: updates.fullName,
    firstName: updates.firstName,
    lastName: updates.lastName,
    birthday: updates.birthday,
    age: updates.age,
    address: updates.address,
    contactNumber: updates.contactNumber,
    profilePicture: updates.profilePicture,
    school: updates.school,
    course: updates.course,
    yearLevel: updates.yearLevel
  };
  Object.keys(allowed).forEach((key) => {
    if (allowed[key] === undefined) delete allowed[key];
  });

  const { data, error } = await client
    .from('users')
    .update(toSnakeCase(allowed))
    .eq('id', userId)
    .select()
    .single();
  if (error) throw error;
  toast.success('Profile updated successfully.');
  return toCamelCase(data);
}

export function hasRole(currentUser, role) {
  return normalizeRole(currentUser?.role) === normalizeRole(role);
}

export function isAdmin(currentUser) {
  return isAdminAccount(currentUser);
}

export function isStudent(currentUser) {
  return ['OJT/INTERN', 'STUDENT', 'TRAINEE'].includes(normalizeRole(currentUser?.role));
}

export function isAuthenticated(currentUser) {
  return Boolean(currentUser);
}

export { rememberUser as syncAuthMarker };
