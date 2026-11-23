import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';

/**
 * Sends a recovery session to the screen that can actually use it.
 *
 * A password reset link does not always arrive on `/reset-password`. Supabase
 * appends the token to whatever `redirect_to` it was given, and when that URL
 * is not allow-listed under Authentication -> URL Configuration it silently
 * falls back to the project's Site URL instead. The browser then lands on the
 * home page with a valid recovery session, `PASSWORD_RECOVERY` fires, and
 * nothing happens: no error, no form, no way to set a new password. From the
 * outside that is indistinguishable from "change password is broken".
 *
 * So the session itself is the trigger, not the URL. Wherever the link drops
 * the visitor, this moves them to the reset form.
 */
const RECOVERY_PATHS = ['/reset-password', '/change-password', '/forgot-password'];

export function RecoveryRedirect() {
  const { recoveryUserId } = useApp();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    if (!recoveryUserId) return;
    if (RECOVERY_PATHS.includes(pathname)) return;
    navigate('/reset-password', { replace: true });
  }, [recoveryUserId, pathname, navigate]);

  return null;
}

export default RecoveryRedirect;
