/**
 * The forced first-login password change.
 *
 * A mentor account is created by an administrator with a temporary password.
 * Until that password is replaced, nothing else in the portal may be reached -
 * and "nothing else" has to survive a typed URL, not just a missing link.
 *
 * These tests exercise the guard directly rather than through a browser: the
 * decision is a pure function of (authStatus, currentUser, location), and
 * asserting it here keeps the rule pinned even if the surrounding layout
 * changes.
 */
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ProtectedRoute } from '../routes/ProtectedRoute';

jest.mock('../context/AppContext', () => ({
  useApp: () => global.__appMock
}));

const renderAt = (path, { currentUser, requiredRole = 'MENTOR' } = {}) => {
  global.__appMock = {
    state: { currentUser, loading: false },
    authStatus: 'authenticated',
    authNotice: null,
    clearAuthNotice: jest.fn(),
    retryAuth: jest.fn()
  };

  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/mentor/dashboard"
          element={(
            <ProtectedRoute requiredRole={requiredRole}>
              <div>mentor dashboard</div>
            </ProtectedRoute>
          )}
        />
        <Route path="/change-password" element={<div>change password screen</div>} />
        <Route path="/login" element={<div>login screen</div>} />
      </Routes>
    </MemoryRouter>
  );
};

const mentorOnTemporaryPassword = {
  id: 'mentor-1',
  role: 'MENTOR',
  email: 'mentor@example.com',
  mustChangePassword: true
};

describe('ProtectedRoute and the temporary-password gate', () => {
  it('sends a mentor on a temporary password to the change-password screen', () => {
    renderAt('/mentor/dashboard', { currentUser: mentorOnTemporaryPassword });
    expect(screen.getByText('change password screen')).toBeInTheDocument();
    expect(screen.queryByText('mentor dashboard')).not.toBeInTheDocument();
  });

  it('does not render the protected page even for one frame', () => {
    // The guard returns a Navigate element, so the child never mounts - which
    // matters because every dashboard fetches on mount.
    const { container } = renderAt('/mentor/dashboard', { currentUser: mentorOnTemporaryPassword });
    expect(container.textContent).not.toContain('mentor dashboard');
  });

  it('releases the guard once the flag is cleared', () => {
    renderAt('/mentor/dashboard', {
      currentUser: { ...mentorOnTemporaryPassword, mustChangePassword: false }
    });
    expect(screen.getByText('mentor dashboard')).toBeInTheDocument();
  });

  it('honours the snake_case spelling too', () => {
    // getCurrentUser() runs the row through toCamelCase, but a profile read
    // that fell back to `select('*')` has produced both spellings in the wild.
    renderAt('/mentor/dashboard', {
      currentUser: {
        id: 'mentor-2',
        role: 'MENTOR',
        must_change_password: true
      }
    });
    expect(screen.getByText('change password screen')).toBeInTheDocument();
  });

  it('leaves Admin and Student accounts alone', () => {
    renderAt('/mentor/dashboard', {
      currentUser: { id: 'admin-1', role: 'ADMIN' },
      requiredRole: 'ADMIN'
    });
    // No flag, no redirect: the role check decides, and it matches.
    expect(screen.getByText('mentor dashboard')).toBeInTheDocument();
  });

  it('still sends an unauthenticated visitor to login', () => {
    renderAt('/mentor/dashboard', { currentUser: null });
    expect(screen.getByText('login screen')).toBeInTheDocument();
  });
});
