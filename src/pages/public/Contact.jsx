import { useCallback, useEffect, useState } from 'react';
import FolderFloat from '../../components/FolderFloat';
import { ContactForm } from '../../components/ContactForm';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { OFFICE_LOCATIONS } from '../../utils/geofence';
import { OFFICE_HOURS, formatHour, officeStatus } from '../../utils/officeHours';
import './Contact.css';

/**
 * The foundation's published contact details.
 *
 * One object, because the folder items, the dialogs and the copy buttons must
 * not be allowed to drift apart - a menu that dials a number the dialog below
 * does not show is worse than no shortcut at all.
 *
 * The addresses are imported rather than retyped: `OFFICE_LOCATIONS` is the
 * same list the geofence uses to decide whether a trainee is on site, so the
 * two can never disagree about where the buildings are.
 */
const CONTACT = {
  email: 'info@hyt-foundation.org',
  phone: '+63 2 1234 5678',
  // E.164, derived from the published number: +63 (PH) 2 (Metro Manila) 1234 5678.
  phoneHref: 'tel:+63212345678',
  hours: OFFICE_HOURS.label,
  fallbackEmail: 'augosteeval@gmail.com'
};

/**
 * Google Maps by coordinates rather than by address text.
 *
 * The stored addresses are the ones the office recognises ("HYT Foundation
 * Building, Natividad, QC"), not postal addresses a geocoder is guaranteed to
 * resolve. A coordinate query always lands on the pin the geofence uses.
 */
const mapsUrl = ({ latitude, longitude }) =>
  `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;

/**
 * The folder's five pills. Order is deliberate: the two ways to reach a person
 * first, the two pieces of reference information next, the form last.
 */
const CONTACT_ITEMS = [
  { label: 'Email Us', value: 'email' },
  { label: 'Call Us', value: 'phone' },
  { label: 'Location', value: 'location' },
  { label: 'Office Hours', value: 'hours' },
  { label: 'Send a Message', value: 'message' }
];

const MODAL_TITLES = {
  email: 'Email us',
  phone: 'Call us',
  location: 'Where to find us',
  hours: 'Office hours',
  message: 'Send us a message'
};

/**
 * Folder geometry, by viewport.
 *
 * The floating cloud is roughly twice `spread` wide and sits above the folder,
 * so a size that looks generous on a desktop column overflows a phone. Scaling
 * the props rather than the element keeps the physics honest: matter-js reads
 * these same numbers when it builds the world, so the pills stay inside the
 * walls they are drawn inside.
 */
const folderSizeFor = (width) => {
  if (width < 480) return { width: 168, height: 132, spread: 118, radius: 13 };
  if (width < 768) return { width: 190, height: 142, spread: 136, radius: 14 };
  if (width < 1100) return { width: 210, height: 152, spread: 168, radius: 15 };
  return { width: 232, height: 164, spread: 200, radius: 16 };
};

const useFolderSize = () => {
  const [size, setSize] = useState(() => folderSizeFor(
    typeof window !== 'undefined' ? window.innerWidth : 1280
  ));

  useEffect(() => {
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setSize(folderSizeFor(window.innerWidth)));
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  return size;
};

/**
 * Clipboard write with a fallback.
 *
 * `navigator.clipboard` is unavailable in an insecure context - a phone opening
 * the LAN address of a dev server, for instance - and there the only thing that
 * works is the deprecated `execCommand`. Returns a boolean so the button can say
 * "Copy failed" instead of silently doing nothing.
 */
const copyText = async (text) => {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) {
    // Permission denied, or not a secure context. Fall through to execCommand.
  }

  try {
    const node = document.createElement('textarea');
    node.value = text;
    node.setAttribute('readonly', '');
    node.style.position = 'fixed';
    node.style.top = '-1000px';
    node.style.opacity = '0';
    document.body.appendChild(node);
    node.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(node);
    return copied;
  } catch (error) {
    return false;
  }
};

function CopyButton({ value, label = 'Copy' }) {
  const [state, setState] = useState('idle');

  useEffect(() => {
    if (state === 'idle') return undefined;
    const timer = window.setTimeout(() => setState('idle'), 2200);
    return () => window.clearTimeout(timer);
  }, [state]);

  const handleCopy = async () => {
    const copied = await copyText(value);
    setState(copied ? 'copied' : 'failed');
  };

  return (
    <Button type="button" variant="outline" size="sm" onClick={handleCopy}>
      {/* Announced, not just shown: a sighted user sees the label change, and
          a screen-reader user needs the same confirmation. */}
      <span aria-live="polite">
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}
      </span>
    </Button>
  );
}

/**
 * Contact Us.
 *
 * Every contact option lives behind one interactive folder. There used to be a
 * column of static cards beside a permanently visible form; the folder already
 * advertised those same four options as actions, so the page said everything
 * twice and the form pushed the actual answer far down the screen. Now the
 * folder is the whole menu and each option opens a dialog with the detail.
 */
export function Contact() {
  const folderSize = useFolderSize();
  const [active, setActive] = useState(null);
  const [status, setStatus] = useState(() => officeStatus());

  // Recomputed on open, then every half minute for as long as the page is up:
  // someone reading it at 4:59 pm should not be told "Open now" at 5:10 pm, and
  // the same line is printed under the folder, so it has to stay true there too.
  useEffect(() => {
    setStatus(officeStatus());
    const timer = window.setInterval(() => setStatus(officeStatus()), 30000);
    return () => window.clearInterval(timer);
  }, [active]);

  const handleSelect = useCallback((value) => {
    setActive(value);
  }, []);

  return (
    <div className="contact-page">
      <section className="page-hero">
        <div className="container">
          <h1 className="page-title">Contact Us</h1>
          <p className="page-subtitle">
            Get in touch with us. We&apos;re here to help and answer your questions
          </p>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="contact-stage">
            <h2 className="section-title contact-stage-title">Get in Touch</h2>
            <p className="section-text contact-stage-text">
              Have questions about our programs, opportunities, or platform?
              We&apos;d love to hear from you. Open the folder and pick how
              you&apos;d like to reach us.
            </p>

            {/* The stage reserves the air the pills float into. Without it they
                overlap the paragraph above and look clipped rather than
                lifted. */}
            <div className="contact-folder-stage">
              <FolderFloat
                items={CONTACT_ITEMS}
                label="Get in Touch"
                sublabel={`Reach us — ${CONTACT_ITEMS.length} ways`}
                // Click, not hover: the folder sits in a long scrolling page,
                // and opening on pointer-enter means it fires every time
                // someone scrolls past it.
                trigger="click"
                closeOnSelect
                physics
                drift={0.4}
                onSelect={handleSelect}
                folderColor="#279EB6"
                frontColor="#B4E5F1"
                paperColor="#FFFFFF"
                itemColor="#FFFFFF"
                itemTextColor="#1F2937"
                labelColor="#0B3B44"
                width={folderSize.width}
                height={folderSize.height}
                radius={folderSize.radius}
                spread={folderSize.spread}
                lift={26}
                tilt={7}
                flapAngle={32}
                restAngle={15}
                openDuration={520}
                stagger={45}
                bounce={0.3}
              />
            </div>

            <p className="contact-stage-hint">
              <span className={`contact-stage-dot ${status.isOpen ? 'is-open' : ''}`} aria-hidden="true" />
              {status.headline} · {CONTACT.hours}
            </p>
          </div>
        </div>
      </section>

      <Modal
        isOpen={Boolean(active)}
        onClose={() => setActive(null)}
        title={active ? MODAL_TITLES[active] : ''}
      >
        {active === 'email' && (
          <div className="contact-dialog">
            <p className="contact-dialog-lead">
              Email is the best route for anything with an attachment - a
              requirement, a form, a document that needs signing.
            </p>
            <div className="contact-dialog-value">{CONTACT.email}</div>
            <div className="contact-dialog-actions">
              <CopyButton value={CONTACT.email} label="Copy address" />
              <a className="contact-dialog-link" href={`mailto:${CONTACT.email}`}>
                Open in mail app
              </a>
            </div>
            <p className="contact-dialog-note">
              We reply within one business day, {CONTACT.hours}.
            </p>
          </div>
        )}

        {active === 'phone' && (
          <div className="contact-dialog">
            <p className="contact-dialog-lead">
              Call the office for anything urgent - an absence, a schedule
              change, or a concern about a posting.
            </p>
            <div className="contact-dialog-value">{CONTACT.phone}</div>
            <div className="contact-dialog-actions">
              <CopyButton value={CONTACT.phone} label="Copy number" />
              <a className="contact-dialog-link" href={CONTACT.phoneHref}>
                Call now
              </a>
            </div>
            <p className="contact-dialog-note">
              Answered {OFFICE_HOURS.label}. Outside those hours, email is
              checked the next working morning.
            </p>
          </div>
        )}

        {active === 'location' && (
          <div className="contact-dialog">
            <p className="contact-dialog-lead">
              We have two offices. Both are accepted clock-in sites for OJT and
              Trainee attendance.
            </p>
            <ul className="contact-office-list">
              {OFFICE_LOCATIONS.map((office) => (
                <li key={office.name} className="contact-office">
                  <span className="contact-office-name">{office.name}</span>
                  <span className="contact-office-address">{office.address}</span>
                  <a
                    className="contact-dialog-link"
                    href={mapsUrl(office)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open in Google Maps
                  </a>
                </li>
              ))}
            </ul>
            <p className="contact-dialog-note">
              Attendance must be logged within 100 metres of either building.
            </p>
          </div>
        )}

        {active === 'hours' && (
          <div className="contact-dialog">
            <p className="contact-dialog-lead">
              All times are Philippine time (Asia/Manila).
            </p>
            <div className={`contact-status ${status.isOpen ? 'is-open' : 'is-closed'}`}>
              <span className="contact-status-dot" aria-hidden="true" />
              <div>
                <strong className="contact-status-headline">{status.headline}</strong>
                <span className="contact-status-detail">{status.detail}</span>
              </div>
            </div>
            <dl className="contact-hours-list">
              <div>
                <dt>Monday - Friday</dt>
                <dd>{formatHour(OFFICE_HOURS.openHour)} - {formatHour(OFFICE_HOURS.closeHour)}</dd>
              </div>
              <div>
                <dt>Saturday - Sunday</dt>
                <dd>Closed</dd>
              </div>
            </dl>
            <p className="contact-dialog-note">
              Messages sent outside these hours are answered on the next working
              day.
            </p>
          </div>
        )}

        {active === 'message' && (
          <div className="contact-dialog">
            <p className="contact-dialog-lead">
              Send us a message and we&apos;ll respond as soon as possible. No
              account needed.
            </p>
            {/* The form ends with its own "or email us directly at" fallback,
                so this dialog does not repeat it. */}
            <ContactForm embedded onSent={() => setActive(null)} />
          </div>
        )}
      </Modal>
    </div>
  );
}

export default Contact;
