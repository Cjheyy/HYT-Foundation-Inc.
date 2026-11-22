/**
 * The contact form, in both of the shapes the site uses.
 *
 * Two things matter here and neither is styling:
 *
 *   1. The form really sends. It once did not - an earlier version of the
 *      contact page ran its own copy that faked the send with `setTimeout` and
 *      reported success every time. This asserts that the EmailJS transport is
 *      actually called with the typed values.
 *   2. The direct-email fallback is always reachable. If the transport is down,
 *      the visitor still needs an address to write to, and it is the one thing
 *      the dialog cannot supply on its own.
 *
 * `embedded` is the variant the contact dialog uses: same fields, same send,
 * no surrounding card, because the dialog already carries the heading.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import emailjs from '@emailjs/browser';
import { ContactForm } from './ContactForm';

jest.mock('@emailjs/browser', () => ({
  __esModule: true,
  default: { init: jest.fn(), send: jest.fn(() => Promise.resolve({ status: 200 })) }
}));

jest.mock('react-toastify', () => ({
  toast: { success: jest.fn(), error: jest.fn() }
}));

beforeEach(() => {
  jest.clearAllMocks();
  emailjs.send.mockImplementation(() => Promise.resolve({ status: 200 }));
});

const fill = () => {
  fireEvent.change(screen.getByLabelText(/Your Name/i), { target: { value: 'Ana Cruz' } });
  fireEvent.change(screen.getByLabelText(/Email Address/i), { target: { value: 'ana@example.com' } });
  fireEvent.change(screen.getByLabelText(/Subject/i), { target: { value: 'OJT hours' } });
  fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: 'How do I log an absence?' } });
};

describe('ContactForm', () => {
  it('renders its own heading and card when it is the whole section', () => {
    const { container } = render(<ContactForm />);
    expect(screen.getByRole('heading', { name: 'Send Us a Message' })).toBeInTheDocument();
    expect(container.querySelector('.contact-form-card')).toBeInTheDocument();
    expect(container.querySelector('.contact-form--embedded')).toBeNull();
  });

  it('drops the card and the heading in embedded mode', () => {
    const { container } = render(<ContactForm embedded />);
    expect(container.querySelector('.contact-form-card')).toBeNull();
    expect(container.querySelector('.contact-form--embedded')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Send Us a Message' })).not.toBeInTheDocument();
  });

  it('keeps every field in both modes', () => {
    const { container, unmount } = render(<ContactForm embedded />);
    ['Your Name', 'Email Address', 'Subject', 'Message']
      .forEach((label) => expect(screen.getByLabelText(new RegExp(label, 'i'))).toBeInTheDocument());
    unmount();

    render(<ContactForm />);
    ['Your Name', 'Email Address', 'Subject', 'Message']
      .forEach((label) => expect(screen.getByLabelText(new RegExp(label, 'i'))).toBeInTheDocument());
    expect(container).toBeTruthy();
  });

  it('always offers the direct email address', () => {
    render(<ContactForm embedded />);
    expect(screen.getByRole('link', { name: 'talent.dreamacademy@gmail.com' }))
      .toHaveAttribute('href', 'mailto:talent.dreamacademy@gmail.com');
  });

  it('sends the typed values through EmailJS', async () => {
    render(<ContactForm embedded />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: /Send Message/i }));

    await waitFor(() => expect(emailjs.send).toHaveBeenCalledTimes(1));
    const [, , params] = emailjs.send.mock.calls[0];
    expect(params).toMatchObject({
      from_name: 'Ana Cruz',
      from_email: 'ana@example.com',
      subject: 'OJT hours',
      message: 'How do I log an absence?',
      reply_to: 'ana@example.com'
    });
  });

  it('reports the callback only after the send succeeds', async () => {
    const onSent = jest.fn();
    render(<ContactForm embedded onSent={onSent} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: /Send Message/i }));

    await waitFor(() => expect(onSent).toHaveBeenCalled());
  });

  it('does not report success when the send fails', async () => {
    emailjs.send.mockImplementation(() => Promise.reject(new Error('network down')));
    const onSent = jest.fn();
    render(<ContactForm embedded onSent={onSent} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: /Send Message/i }));

    await waitFor(() => expect(emailjs.send).toHaveBeenCalled());
    // Closing the dialog over a failed send would look exactly like a success.
    expect(onSent).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Send Message/i })).toBeInTheDocument();
  });

  it('refuses to send an empty form', async () => {
    render(<ContactForm embedded />);
    fireEvent.click(screen.getByRole('button', { name: /Send Message/i }));

    expect(await screen.findByText('Name is required')).toBeInTheDocument();
    expect(emailjs.send).not.toHaveBeenCalled();
  });
});
