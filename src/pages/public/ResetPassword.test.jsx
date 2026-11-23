/**
 * The password reset screen, and the two shapes a reset link can arrive in.
 *
 * This is the bug that made "change password" look broken: a link carrying
 * `?token_hash=` was never exchanged for a session, so the page fell straight
 * through to "This reset link is no longer valid" even though the link was
 * perfectly good. Only the implicit `#access_token` shape worked, because the
 * Supabase client consumes that one by itself.
 *
 * Both shapes are asserted here against the real component, with only the
 * network edges mocked, so what is tested is the actual gate rather than a
 * reimplementation of it.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ResetPassword } from './ResetPassword';

// Prefixed with `mock` because jest.mock factories are hoisted above the
// module body and may only reference variables named that way.
const mockVerifyOtp = jest.fn();
const mockUpdateUser = jest.fn();

jest.mock('../../config/supabase', () => ({
  supabase: {
    auth: {
      verifyOtp: (...args) => mockVerifyOtp(...args),
      updateUser: (...args) => mockUpdateUser(...args)
    }
  },
  SUPABASE_CONFIG_ERROR: null
}));

jest.mock('../../context/AppContext', () => ({
  useApp: () => global.__appMock
}));

jest.mock('react-toastify', () => ({
  toast: { success: jest.fn(), warning: jest.fn(), error: jest.fn() }
}));

const STRONG = 'HytePortal2026!';

const renderAt = (url, { recoveryUserId = null, authStatus = 'anonymous' } = {}) => {
  const signOut = jest.fn().mockResolvedValue(undefined);
  global.__appMock = { authStatus, recoveryUserId, signOut };

  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/login" element={<div>login screen</div>} />
        <Route path="/forgot-password" element={<div>forgot password screen</div>} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockVerifyOtp.mockResolvedValue({ error: null });
  mockUpdateUser.mockResolvedValue({ error: null });
});

describe('ResetPassword link handling', () => {
  it('exchanges a token_hash link for a session and shows the form', async () => {
    const { container } = renderAt('/reset-password?token_hash=abc123&type=recovery');

    await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalledWith({
      token_hash: 'abc123',
      type: 'recovery'
    }));

    // The whole point: the form is reachable, and the link is not called dead.
    await waitFor(() => {
      expect(container.querySelector('input[name="newPassword"]')).toBeTruthy();
    });
    expect(screen.queryByText(/no longer valid/i)).toBeNull();
  });

  it('does not spend the token twice when AppContext already reported recovery', async () => {
    const { container } = renderAt('/reset-password#access_token=xyz', {
      recoveryUserId: 'user-1',
      authStatus: 'anonymous'
    });

    await waitFor(() => {
      expect(container.querySelector('input[name="newPassword"]')).toBeTruthy();
    });
    expect(mockVerifyOtp).not.toHaveBeenCalled();
  });

  it('shows the form for an implicit link with no token in the URL', async () => {
    const { container } = renderAt('/reset-password', {
      recoveryUserId: 'user-1',
      authStatus: 'anonymous'
    });

    await waitFor(() => {
      expect(container.querySelector('input[name="newPassword"]')).toBeTruthy();
    });
  });

  it('says the link is dead when there is no session and no token', async () => {
    renderAt('/reset-password');

    await waitFor(() => {
      expect(screen.getByText(/no longer valid/i)).toBeTruthy();
    });
    expect(mockVerifyOtp).not.toHaveBeenCalled();
  });

  it('reports why a rejected token failed instead of a generic message', async () => {
    mockVerifyOtp.mockResolvedValue({
      error: { message: 'Token has expired or is invalid', code: 'otp_expired' }
    });

    renderAt('/reset-password?token_hash=stale&type=recovery');

    await waitFor(() => {
      expect(screen.getByText(/no longer valid/i)).toBeTruthy();
    });
    expect(screen.getByRole('alert').textContent).toMatch(/expired|invalid/i);
  });
});

describe('ResetPassword submit', () => {
  it('saves the new password, signs out and returns to login', async () => {
    const { container } = renderAt('/reset-password?token_hash=abc123&type=recovery', {
      recoveryUserId: null
    });

    await waitFor(() => {
      expect(container.querySelector('input[name="newPassword"]')).toBeTruthy();
    });

    fireEvent.change(container.querySelector('input[name="newPassword"]'), { target: { value: STRONG } });
    fireEvent.change(container.querySelector('input[name="confirmPassword"]'), { target: { value: STRONG } });
    fireEvent.click(container.querySelector('button[type="submit"]'));

    await waitFor(() => expect(mockUpdateUser).toHaveBeenCalledWith({ password: STRONG }));
    await waitFor(() => expect(global.__appMock.signOut).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('login screen')).toBeTruthy());
  });
});
