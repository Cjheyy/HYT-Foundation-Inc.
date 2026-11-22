import { render, screen } from '@testing-library/react';
import { Input } from './Input';

/**
 * The label wiring in `Input` was already right. What was not is subtler and
 * cost real feedback: `aria-describedby` was computed from the error/help state
 * and then spread over by `{...props}`, which comes last. `PasswordField` passes
 * `aria-describedby` on every render - often as `undefined` - so the computed
 * value was replaced, and when it was `undefined` the attribute was removed
 * outright. A password error was drawn on screen but never announced with the
 * field.
 *
 * These tests pin the merge: the caller's ids and the computed ones both
 * survive.
 */
describe('Input', () => {
  it('gives the control an accessible name from its label', () => {
    render(<Input label="Full name" value="" onChange={() => {}} />);

    expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
  });

  it('points the control at its error', () => {
    render(<Input label="Email" value="" onChange={() => {}} error="Enter a valid email" />);

    const field = screen.getByLabelText(/email/i);
    const describedBy = field.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy)).toHaveTextContent('Enter a valid email');
    expect(field).toHaveAttribute('aria-invalid', 'true');
  });

  it('keeps the error link when a parent passes aria-describedby as undefined', () => {
    // Exactly what PasswordField does: it always forwards the prop, whether or
    // not it has a value.
    render(<Input label="Password" value="" onChange={() => {}} error="Too short" aria-describedby={undefined} />);

    const field = screen.getByLabelText(/password/i);
    const describedBy = field.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy)).toHaveTextContent('Too short');
  });

  it('merges a caller-supplied aria-describedby with the error', () => {
    render(
      <>
        <span id="rules">At least 8 characters</span>
        <Input
          label="Password"
          value=""
          onChange={() => {}}
          error="Too short"
          aria-describedby="rules"
        />
      </>
    );

    const field = screen.getByLabelText(/password/i);
    const ids = (field.getAttribute('aria-describedby') || '').split(' ');
    expect(ids).toContain('rules');
    expect(ids.length).toBeGreaterThan(1);
  });

  it('omits aria-describedby when there is neither error nor help', () => {
    render(<Input label="School" value="" onChange={() => {}} />);

    expect(screen.getByLabelText(/school/i)).not.toHaveAttribute('aria-describedby');
  });
});
