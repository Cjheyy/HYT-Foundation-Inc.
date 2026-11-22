/**
 * Contact Us - the folder-only layout.
 *
 * Three things are being protected here, and none is cosmetic:
 *
 *   1. The folder is the real interactive component, not a picture of one -
 *      it opens, and its pills are real buttons.
 *   2. Every pill opens the dialog that answers it. A floating menu that only
 *      animates is a trap.
 *   3. The static cards and the permanently visible form are gone. That is the
 *      point of the refactor; if they come back the page says everything twice
 *      again, so the absence is asserted rather than assumed.
 *
 * jsdom implements neither `matchMedia` nor the clipboard API, so both are
 * stubbed. Anything else would be testing jsdom rather than this page.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Contact } from './Contact';

jest.mock('../../components/ContactForm', () => ({
  ContactForm: ({ embedded }) => <div>contact form{embedded ? ' embedded' : ''}</div>
}));

const writeText = jest.fn(() => Promise.resolve());

beforeEach(() => {
  jest.clearAllMocks();
  // jsdom ships no matchMedia. The page uses it for the reduced-motion check
  // and the FolderFloat uses it to decide whether to animate.
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false
  }));
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true
  });
});

const openFolder = (container) => {
  const trigger = container.querySelector('.folder-float__trigger');
  fireEvent.click(trigger);
  return trigger;
};

const pick = (container, label) => {
  openFolder(container);
  fireEvent.click(screen.getByText(label));
};

describe('Contact Us', () => {
  it('offers all five contact options in the folder', () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    expect(container.querySelector('.folder-float')).toBeInTheDocument();
    const pills = [...container.querySelectorAll('.folder-float__item')]
      .map((pill) => pill.textContent.trim());
    expect(pills).toEqual(['Email Us', 'Call Us', 'Location', 'Office Hours', 'Send a Message']);
  });

  it('labels the folder "Get in Touch" and counts the ways to reach it', () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    const folder = container.querySelector('.folder-float');
    expect(folder.textContent).toContain('Get in Touch');
    expect(folder.textContent).toContain('Reach us — 5 ways');
  });

  it('opens when the folder is pressed', () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    const trigger = openFolder(container);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('no longer renders the static detail cards or a permanent form', () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    // The refactor's whole point: one menu, no duplicate column of cards.
    expect(container.querySelector('.contact-detail-card')).toBeNull();
    expect(container.querySelector('.contact-grid')).toBeNull();
    expect(screen.queryByText('contact form')).not.toBeInTheDocument();
  });

  it('opens the email dialog with the address and a copy button', async () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    pick(container, 'Email Us');

    expect(await screen.findByText('talent.dreamacademy@gmail.com')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in mail app' }))
      .toHaveAttribute('href', 'mailto:talent.dreamacademy@gmail.com');

    fireEvent.click(screen.getByRole('button', { name: 'Copy address' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('talent.dreamacademy@gmail.com'));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('opens the call dialog with a tel: link', async () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    pick(container, 'Call Us');

    expect(await screen.findByText('+63 2 1234 5678')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Call now' })).toHaveAttribute('href', 'tel:+63212345678');
  });

  it('opens the location dialog with a Maps link per office', async () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    pick(container, 'Location');

    const links = await screen.findAllByRole('link', { name: 'Open in Google Maps' });
    expect(links).toHaveLength(2);
    links.forEach((link) => {
      expect(link).toHaveAttribute('href', expect.stringContaining('google.com/maps'));
      // A Maps link that opens in the same tab loses the form the visitor was
      // about to fill in.
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    });
    expect(screen.getByText('HYT Building')).toBeInTheDocument();
    expect(screen.getByText('Atlanta San Juan Building')).toBeInTheDocument();
  });

  it('prints the full postal address of each office, line by line', async () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    pick(container, 'Location');
    await screen.findAllByRole('link', { name: 'Open in Google Maps' });

    // The address is the one thing a visitor copies to send a letter or fill a
    // form. It is asserted in full, and per line, because a single wrapped run
    // is exactly the shape that lets a truncated address ship unnoticed.
    const lines = Array.from(container.querySelectorAll('.contact-office-address-line'))
      .map((node) => node.textContent);

    expect(lines).toEqual([
      '55 Natividad St., San Francisco del Monte',
      'Brgy. Paltok, Quezon City',
      'Philippines',
      'Suite 1004 Atlanta Center',
      '31 Annapolis St., Greenhills',
      '1502 San Juan City, Metro Manila'
    ]);
  });

  it('shows the live open/closed status in the office hours dialog', async () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    pick(container, 'Office Hours');

    // Whichever side of the boundary the clock is on, one of the two must be
    // stated - an empty status is the failure this guards against.
    const status = await waitFor(() => container.querySelector('.contact-status'));
    expect(status).toBeInTheDocument();
    expect(['Open now', 'Closed right now', 'Closed for the weekend'])
      .toContain(status.querySelector('.contact-status-headline').textContent);
    expect(screen.getByText('Monday - Friday')).toBeInTheDocument();
  });

  it('opens the message dialog with the embedded form', async () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    pick(container, 'Send a Message');

    // `embedded` matters: the dialog already has a title, so the form must not
    // arrive wrapped in its own card and heading.
    expect(await screen.findByText('contact form embedded')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Send us a message' })).toBeInTheDocument();
  });

  it('closes the dialog on Escape', async () => {
    const { container } = render(<MemoryRouter><Contact /></MemoryRouter>);
    pick(container, 'Email Us');

    expect(await screen.findByText('talent.dreamacademy@gmail.com')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByText('talent.dreamacademy@gmail.com')).not.toBeInTheDocument();
    });
  });
});
