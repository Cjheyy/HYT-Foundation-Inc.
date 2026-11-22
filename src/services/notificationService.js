import emailjs from '@emailjs/browser';

/**
 * Transactional notifications sent through the project's existing EmailJS
 * account.
 *
 * There is no server in this deployment - it is a static CRA build on Vercel
 * talking straight to Supabase - so EmailJS is the email transport the project
 * already uses for the Contact Us form (src/components/ContactForm.jsx). Reusing
 * it means no new secret, no service-role key anywhere near the browser, and no
 * new infrastructure to keep alive.
 *
 * Two rules this module keeps, because breaking either one is worse than not
 * sending at all:
 *
 *   1. **It never reports a send it did not make.** `emailjs.send` rejects on
 *      failure and that rejection is re-thrown. Callers decide how to tell the
 *      user; none of them may say "we emailed you" off a resolved promise they
 *      did not check.
 *   2. **The destination comes from the caller, not the template.** `to_email`
 *      is passed explicitly so the message goes to the account holder's own
 *      address rather than a fixed inbox.
 *
 * The template ids are overridable through the environment. The defaults are the
 * ids already in use by the contact form, which means this works on the current
 * account without any dashboard work; a dedicated "password changed" template
 * can be swapped in later by setting the two variables.
 */

const SERVICE_ID = process.env.REACT_APP_EMAILJS_SERVICE_ID || 'service_jtooogf';
const PASSWORD_TEMPLATE_ID = process.env.REACT_APP_EMAILJS_PASSWORD_TEMPLATE_ID || '5lfg2w9';
const PUBLIC_KEY = process.env.REACT_APP_EMAILJS_PUBLIC_KEY || 'TTj5Qz8wRgU4ouTVWfZ0O';

// Where a reply should land, and who the message appears to come from. These
// mirror the contact addresses the foundation already publishes.
const FROM_NAME = 'HYT Foundation';
const REPLY_TO = 'talent.dreamacademy@gmail.com';

let initialised = false;
const ensureInit = () => {
  if (initialised) return;
  emailjs.init(PUBLIC_KEY);
  initialised = true;
};

/**
 * The body of the confirmation email.
 *
 * Written as plain text with blank lines rather than HTML: the shared template
 * renders `message` inside its own layout, so markup here would either be
 * escaped or fight the template. Plain paragraphs read correctly either way.
 */
const buildPasswordChangedMessage = ({ fullName, email, changedAt }) => {
  const name = fullName || 'there';
  const when = changedAt
    ? changedAt.toLocaleString('en-PH', { dateStyle: 'long', timeStyle: 'short' })
    : 'just now';

  return [
    `Hello ${name},`,
    '',
    'This is a confirmation that the password for your HYT Foundation account was changed successfully.',
    '',
    `Account: ${email}`,
    `Changed: ${when}`,
    '',
    'You can now sign in to the portal using your new password. For your security, the password you were given when the account was created no longer works.',
    '',
    'If you did not make this change, please contact us immediately at talent.dreamacademy@gmail.com so we can secure your account.',
    '',
    'Thank you,',
    'HYT Foundation',
    'This is an automated message. Please do not reply directly to it.'
  ].join('\n');
};

/**
 * Tell the account holder their password changed.
 *
 * Resolves only when EmailJS has accepted the message. Throws otherwise, so the
 * caller can say "the password changed but the email did not go out" instead of
 * showing a success it cannot back up.
 */
export async function sendPasswordChangedEmail({ toEmail, fullName }) {
  const email = String(toEmail || '').trim().toLowerCase();
  if (!email) throw new Error('No email address to send the confirmation to.');

  ensureInit();

  const templateParams = {
    from_name: FROM_NAME,
    from_email: REPLY_TO,
    reply_to: REPLY_TO,
    to_email: email,
    subject: 'Your HYT Foundation password has been changed',
    message: buildPasswordChangedMessage({
      fullName,
      email,
      changedAt: new Date()
    })
  };

  await emailjs.send(SERVICE_ID, PASSWORD_TEMPLATE_ID, templateParams);
  return { sent: true, to: email };
}
