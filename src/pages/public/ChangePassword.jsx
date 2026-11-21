import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { useApp } from '../../context/AppContext';
import { changeInitialPassword } from '../../services/authService';
import { sendPasswordChangedEmail } from '../../services/notificationService';
import {
  PASSWORD_POLICY,
  PASSWORD_RULES,
  calculatePasswordStrength,
  describeAuthError,
  isPasswordRuleMet,
  validatePassword
} from '../../utils/password';
import { Button } from '../../components/Button';
import { PasswordField } from '../../components/PasswordField';
import { Card } from '../../components/Card';
import hytLogo from '../../assets/HYT.png';
import './Auth.css';
import '../../components/Logo.css';

/**
 * First sign-in for an account created by an administrator.
 *
 * The mentor is given a password over email or in person. That password is
 * temporary, so the portal will not show a dashboard until it has been replaced
 * with one only the mentor knows. This screen is the only reachable destination
 * while `users.must_change_password` is true - ProtectedRoute redirects here
 * from every protected path, so navigating away by URL does not escape it.
 *
 * The full sequence, in order, and the order is the point:
 *
 *   1. Supabase accepts the new password   (`changeInitialPassword`)
 *   2. the temporary-password flag clears  (same call, after step 1 succeeds)
 *   3. the confirmation email is sent      (only for a forced first change)
 *   4. the success message is shown
 *   5. the session is ended and the login page opens
 *
 * Nothing signs the mentor out before step 1 succeeds, so a rejected password
 * (too weak, reused, offline) leaves them on this screen with a real error and
 * their session intact. Step 3 failing does not stop steps 4-5: the password
 * did change, and the user is told plainly that only the email failed.
 *
 * There is deliberately no "skip" and no back link. The only ways out are
 * changing the password or signing out.
 */
export function ChangePassword() {
  const navigate = useNavigate();
  const { state, authStatus, signOut } = useApp();
  const currentUser = state.currentUser;

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // Guarantees one confirmation email per completed change, even if the submit
  // handler somehow runs twice (double click, a retry after a network hiccup).
  const emailSentRef = useRef(false);

  const strength = useMemo(() => calculatePasswordStrength(newPassword), [newPassword]);
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (loading) return;
    setErrors({});

    const validation = validatePassword(newPassword);
    const nextErrors = {};
    if (!newPassword) {
      nextErrors.newPassword = 'Choose a new password';
    } else if (!validation.valid) {
      nextErrors.newPassword = validation.message;
    }
    if (!confirmPassword) {
      nextErrors.confirmPassword = 'Re-enter the new password';
    } else if (newPassword !== confirmPassword) {
      nextErrors.confirmPassword = 'The two passwords do not match';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    try {
      setLoading(true);
      // Read the flag BEFORE the change: it is what tells us this is the
      // forced first sign-in, which is the only case that sends the
      // confirmation email. After changeInitialPassword() the flag is already
      // false, so deciding afterwards would never send anything.
      const wasTemporary = Boolean(currentUser?.mustChangePassword || currentUser?.must_change_password);

      await changeInitialPassword(newPassword);

      // The confirmation email is sent only after Supabase has accepted the new
      // password, and only once. `emailSentRef` survives a retry on this screen,
      // and the flag read above means a second visit - with nothing left to
      // change - does not mail again.
      let emailFailed = false;
      if (wasTemporary && !emailSentRef.current) {
        emailSentRef.current = true;
        try {
          await sendPasswordChangedEmail({
            toEmail: currentUser?.email,
            fullName: currentUser?.fullName || currentUser?.full_name
          });
        } catch (emailError) {
          // The password really did change, so the account is not left in a
          // broken state - but we must not claim the email went out.
          console.error('Password changed, but the confirmation email failed:', emailError);
          emailFailed = true;
        }
      }

      if (emailFailed) {
        toast.warning(
          'Your password was saved, but the confirmation email could not be sent. '
          + 'You can sign in with your new password now.',
          { autoClose: 9000 }
        );
      } else {
        toast.success('Password updated. Please sign in again with your new password.');
      }

      // Sign out only now: the password is saved and the notification step has
      // finished one way or the other. A failed change never reaches this line,
      // so a mentor is never thrown out as if the change had worked.
      try {
        await signOut();
      } catch (signOutError) {
        // Supabase already invalidated the old token when the password changed.
        // A sign-out that reports an error here still leaves the session
        // unusable, and the login page is the right destination regardless.
        console.warn('Sign-out after the password change reported an error.', signOutError);
      }

      setNewPassword('');
      setConfirmPassword('');
      navigate('/login', { replace: true });
    } catch (error) {
      console.error('Initial password change failed:', error);
      setErrors({ general: describeAuthError(error) });
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      navigate('/login', { replace: true });
    } catch (error) {
      console.warn('Sign-out from the change-password screen failed.', error);
      navigate('/login', { replace: true });
    } finally {
      setSigningOut(false);
    }
  };

  // Only reachable while the session is being verified.
  if (authStatus === 'initializing' || authStatus === 'verifying') {
    return (
      <div className="auth-page">
        <Card className="auth-card">
          <div className="auth-header">
            <img src={hytLogo} alt="HYT Foundation" className="auth-logo-image" />
            <h1 className="auth-title">Verifying your account...</h1>
          </div>
        </Card>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="auth-page">
        <Card className="auth-card">
          <div className="auth-header">
            <img src={hytLogo} alt="HYT Foundation" className="auth-logo-image" />
            <h1 className="auth-title">Please sign in first</h1>
            <p className="auth-subtitle">
              This page is for accounts that still need to set their own password.
            </p>
          </div>
          <div className="auth-form">
            <Link to="/login" className="btn btn-primary" style={{ display: 'block', textAlign: 'center' }}>
              Go to sign in
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <Card className="auth-card">
        <div className="auth-header">
          <img src={hytLogo} alt="HYT Foundation" className="auth-logo-image" />
          <h1 className="auth-title">Set your own password</h1>
          <p className="auth-subtitle">
            {currentUser.fullName || currentUser.email} is still using the password an
            administrator issued. Choose a new one to continue.
          </p>
        </div>

        {errors.general && <div className="alert alert-error" role="alert">{errors.general}</div>}

        <form onSubmit={handleSubmit} className="auth-form" noValidate>
          <PasswordField
            label="New password"
            name="newPassword"
            value={newPassword}
            onChange={(event) => {
              setNewPassword(event.target.value);
              setErrors((previous) => ({ ...previous, newPassword: '', general: '' }));
            }}
            error={errors.newPassword}
            placeholder={`${PASSWORD_POLICY.minLength}-${PASSWORD_POLICY.maxLength} characters`}
            maxLength={PASSWORD_POLICY.maxLength}
            autoComplete="new-password"
            required
            autoFocus
          />

          {newPassword && (
            <div className={`password-strength strength-${strength.key}`} aria-live="polite">
              <div className="strength-track">
                <div
                  className="strength-bar"
                  style={{ width: `${strength.score * 33.333}%`, background: strength.color }}
                />
              </div>
              <span className="strength-text" style={{ color: strength.color }}>{strength.label}</span>
            </div>
          )}

          <PasswordField
            label="Confirm new password"
            name="confirmPassword"
            value={confirmPassword}
            onChange={(event) => {
              setConfirmPassword(event.target.value);
              setConfirmTouched(true);
              setErrors((previous) => ({ ...previous, confirmPassword: '', general: '' }));
            }}
            onBlur={() => setConfirmTouched(true)}
            error={errors.confirmPassword}
            placeholder="Re-enter your password"
            maxLength={PASSWORD_POLICY.maxLength}
            autoComplete="new-password"
            required
          />

          {confirmTouched && newPassword && (
            <div className={`password-match ${passwordsMatch ? 'match' : 'no-match'}`} aria-live="polite">
              {passwordsMatch
                ? <span className="match-text">✓ Passwords match</span>
                : <span className="no-match-text">✗ Passwords don&apos;t match</span>}
            </div>
          )}

          <div className="password-requirements">
            <p className="requirements-title">Password must contain:</p>
            <ul>
              {PASSWORD_RULES.map((rule) => (
                <li key={rule.id} className={isPasswordRuleMet(rule.id, newPassword) ? 'valid' : ''}>
                  {rule.label}
                </li>
              ))}
            </ul>
          </div>

          <Button type="submit" disabled={loading} fullWidth>
            {loading ? 'Saving...' : 'Save new password'}
          </Button>

          <p className="auth-hint">
            You will be signed out after saving, and asked to sign in again with
            your new password.
          </p>

          <div className="auth-footer">
            <button
              type="button"
              className="auth-link auth-link-button"
              onClick={handleSignOut}
              disabled={signingOut}
            >
              {signingOut ? 'Signing out...' : 'Sign out instead'}
            </button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export default ChangePassword;
