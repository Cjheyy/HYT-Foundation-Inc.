/**
 * The forced first-login password change, end to end.
 *
 * The ordering rules in this screen are the whole requirement, and every one of
 * them is a silent failure if it regresses:
 *
 *   * the confirmation email goes out only AFTER Supabase accepts the password;
 *   * a failed change leaves the mentor signed in, with an error, so they can
 *     retry - it must not throw them out as though it had worked;
 *   * a failed email does not block the sign-out, but is reported honestly;
 *   * the email is sent once, never twice.
 *
 * These are asserted against the real component with the network edges mocked,
 * so the sequence is what is being tested rather than a reimplementation of it.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ChangePassword } from './ChangePassword';
import { changeInitialPassword } from '../../services/authService';
import { sendPasswordChangedEmail } from '../../services/notificationService';

jest.mock('../../services/authService', () => ({
  changeInitialPassword: jest.fn()
}));

jest.mock('../../services/notificationService', () => ({
  sendPasswordChangedEmail: jest.fn()
}));

jest.mock('react-toastify', () => ({
  toast: {
    success: jest.fn(),
    warning: jest.fn(),
    error: jest.fn()
  }
}));

jest.mock('../../context/AppContext', () => ({
  useApp: () => global.__appMock
}));

const { toast } = require('react-toastify');

const MENTOR = {
  id: 'mentor-1',
  role: 'MENTOR',
  email: 'carlo.reyes@gmail.com',
  fullName: 'Carlo Reyes',
  mustChangePassword: true
};

const STRONG = 'HytePortal2026!';

const renderScreen = (user = MENTOR) => {
  const signOut = jest.fn().mockResolvedValue(undefined);
  global.__appMock = {
    state: { currentUser: user, loading: false },
    authStatus: 'authenticated',
    signOut
  };

  const view = render(
    <MemoryRouter initialEntries={['/change-password']}>
      <Routes>
        <Route path="/change-password" element={<ChangePassword />} />
        <Route path="/login" element={<div>login screen</div>} />
      </Routes>
    </MemoryRouter>
  );
  return { ...view, signOut };
};

const fill = (container, { password = STRONG, confirm = STRONG } = {}) => {
  fireEvent.change(container.querySelector('input[name="newPassword"]'), { target: { value: password } });
  fireEvent.change(container.querySelector('input[name="confirmPassword"]'), { target: { value: confirm } });
};

// Queried off the form rather than by accessible name: the label changes while
// the request is in flight ("Saving..."), so a name query is brittle.
const submit = (container) => fireEvent.click(container.querySelector('button[type="submit"]'));

beforeEach(() => {
  jest.clearAllMocks();
  changeInitialPassword.mockResolvedValue({ flagCleared: true });
  sendPasswordChangedEmail.mockResolvedValue({ sent: true });
});

describe('ChangePassword', () => {
  it('changes the password, emails, then signs out to the login page', async () => {
    const { container, signOut } = renderScreen();
    fill(container);
    submit(container);

    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));

    // The order matters: the password must be accepted before anything is
    // claimed to the user, and the email must precede the sign-out.
    const passwordOrder = changeInitialPassword.mock.invocationCallOrder[0];
    const emailOrder = sendPasswordChangedEmail.mock.invocationCallOrder[0];
    const signOutOrder = signOut.mock.invocationCallOrder[0];
    expect(passwordOrder).toBeLessThan(emailOrder);
    expect(emailOrder).toBeLessThan(signOutOrder);

    expect(sendPasswordChangedEmail).toHaveBeenCalledWith({
      toEmail: 'carlo.reyes@gmail.com',
      fullName: 'Carlo Reyes'
    });
    // `findBy` rather than `getBy`: signOut resolving and the router actually
    // rendering /login are two separate ticks, and under load the second one
    // can land after the assertion. Waiting for the destination is also the
    // honest assertion - that the mentor ends up on the login screen.
    expect(await screen.findByText('login screen')).toBeInTheDocument();
  });

  it('sends exactly one email even if the form is submitted twice', async () => {
    const { container, signOut } = renderScreen();
    fill(container);
    submit(container);
    submit(container);
    await waitFor(() => expect(signOut).toHaveBeenCalled());
    expect(sendPasswordChangedEmail).toHaveBeenCalledTimes(1);
  });

  it('does not sign out when the password change fails', async () => {
    changeInitialPassword.mockRejectedValue(
      Object.assign(new Error('Choose a password you have not used before.'), { code: 'same_password' })
    );
    const { container, signOut } = renderScreen();
    fill(container);
    submit(container);

    await waitFor(() => expect(changeInitialPassword).toHaveBeenCalled());
    expect(signOut).not.toHaveBeenCalled();
    expect(sendPasswordChangedEmail).not.toHaveBeenCalled();
    expect(screen.queryByText('login screen')).not.toBeInTheDocument();
    // The mentor stays on the screen with something to act on.
    expect(await screen.findByRole('alert')).toHaveTextContent(/not used before/i);
  });

  it('never claims the email went out when it failed', async () => {
    sendPasswordChangedEmail.mockRejectedValue(new Error('EmailJS 412'));
    const { container, signOut } = renderScreen();
    fill(container);
    submit(container);

    await waitFor(() => expect(signOut).toHaveBeenCalled());
    // The password really did change, so the sign-out still happens - but the
    // user is told the email did not go, and no success toast is shown.
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringMatching(/could not be sent/i),
      expect.anything()
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('refuses a weak password without calling Supabase at all', async () => {
    const { container } = renderScreen();
    fill(container, { password: 'abc', confirm: 'abc' });
    submit(container);

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(changeInitialPassword).not.toHaveBeenCalled();
  });

  it('refuses a mismatched confirmation', async () => {
    const { container } = renderScreen();
    fill(container, { password: STRONG, confirm: 'SomethingElse2026!' });
    submit(container);

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/do not match/i));
    expect(changeInitialPassword).not.toHaveBeenCalled();
  });

  it('skips the email when the account is not on a temporary password', async () => {
    const { container, signOut } = renderScreen({ ...MENTOR, mustChangePassword: false });
    fill(container);
    submit(container);

    await waitFor(() => expect(signOut).toHaveBeenCalled());
    expect(changeInitialPassword).toHaveBeenCalled();
    expect(sendPasswordChangedEmail).not.toHaveBeenCalled();
  });
});
