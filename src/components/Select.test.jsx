import { render, screen } from '@testing-library/react';
import { Select } from './Select';

/**
 * `Select` was the one form component that never got the label wiring that
 * `Input` and `Textarea` have: the `<label>` had no `htmlFor` and the control
 * had no `id`. The two were only visually adjacent, so every dropdown in the
 * portal was announced with no name at all - just the selected option - and
 * clicking the label did not focus it.
 *
 * These tests pin it to the same contract as the other two, so the three cannot
 * drift apart again.
 */
const OPTIONS = [
  { value: 'admin', label: 'Administration' },
  { value: 'media', label: 'Digital Media' }
];

describe('Select', () => {
  it('gives the control an accessible name from its label', () => {
    render(<Select label="Department" value="" onChange={() => {}} options={OPTIONS} />);

    expect(screen.getByLabelText(/department/i)).toBeInTheDocument();
  });

  it('associates the label with the control, not just visually', () => {
    render(<Select label="Department" value="" onChange={() => {}} options={OPTIONS} />);

    const field = screen.getByLabelText(/department/i);
    expect(field.tagName).toBe('SELECT');
    expect(field.id).toBeTruthy();
    expect(document.querySelector(`label[for="${field.id}"]`)).not.toBeNull();
  });

  it('keeps a caller-supplied id instead of generating one', () => {
    render(<Select label="Department" id="dept" value="" onChange={() => {}} options={OPTIONS} />);

    expect(screen.getByLabelText(/department/i)).toHaveAttribute('id', 'dept');
  });

  it('renders the placeholder and every option', () => {
    render(<Select label="Department" placeholder="All departments" value="" onChange={() => {}} options={OPTIONS} />);

    expect(screen.getByRole('option', { name: 'All departments' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Administration' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Digital Media' })).toBeInTheDocument();
  });

  it('marks a required field', () => {
    render(<Select label="Department" required value="" onChange={() => {}} options={OPTIONS} />);

    expect(screen.getByLabelText(/department/i)).toBeRequired();
  });

  it('announces the error and points the control at it', () => {
    render(
      <Select label="Department" value="" onChange={() => {}} options={OPTIONS} error="Pick a department" />
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Pick a department');

    const field = screen.getByLabelText(/department/i);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAttribute('aria-describedby', alert.id);
  });

  it('describes the control with the help text when there is no error', () => {
    render(
      <Select label="Department" value="" onChange={() => {}} options={OPTIONS} help="Used to match postings" />
    );

    const field = screen.getByLabelText(/department/i);
    const helpId = field.getAttribute('aria-describedby');
    expect(helpId).toBeTruthy();
    expect(document.getElementById(helpId)).toHaveTextContent('Used to match postings');
  });

  it('keeps a caller-supplied aria-describedby alongside the help text', () => {
    render(
      <>
        <span id="external-hint">External hint</span>
        <Select
          label="Department"
          value=""
          onChange={() => {}}
          options={OPTIONS}
          help="Used to match postings"
          aria-describedby="external-hint"
        />
      </>
    );

    const field = screen.getByLabelText(/department/i);
    const ids = (field.getAttribute('aria-describedby') || '').split(' ');
    expect(ids).toContain('external-hint');
    expect(ids.length).toBeGreaterThan(1);
  });
});
