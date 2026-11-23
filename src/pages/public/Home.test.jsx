import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Home } from './Home';
import { DA_ACCENTS, DA_UNITS } from '../../data/dreamAcademy';

// Swiper is stubbed globally through `jest.moduleNameMapper` in package.json
// (see src/__mocks__/swiper-react.jsx). Jest 27 cannot read swiper v14's
// `exports` map, and the real carousel needs ResizeObserver plus real layout - // neither of which jsdom provides. None of these tests exercise the slider.

jest.mock('../../context/AppContext', () => ({
  useApp: () => ({ state: { opportunities: [], programs: [] } }),
}));

jest.mock('../../components/GalleryModal', () => ({
  GalleryModal: () => null,
}));

const renderHome = () => render(
  <MemoryRouter>
    <Home />
  </MemoryRouter>
);

// Headings are returned in document order, which is how the section-order
// assertions below are made without reaching into the DOM by hand.
const h2Texts = () => screen
  .getAllByRole('heading', { level: 2 })
  .map((node) => node.textContent.trim());

// A handful of assertions are about markup that carries no accessible role - // the presence of a modifier class, or the absence of a legacy one. Testing
// Library deliberately has no query for those, so they are made against the
// serialised document instead.
const markup = () => document.body.innerHTML;
const countIn = (needle) => markup().split(needle).length - 1;
// Exact class-token count. `countIn('dial-node')` would also match `dial-nodes`,
// so this anchors on the whole attribute value.
const countClass = (name) => (markup().match(new RegExp(`class="${name}"`, 'g')) || []).length;
// The unit accents are inline custom properties, read off the serialised markup
// in document order: jsdom's CSSStyleDeclaration does not reliably reflect a
// custom property set through `style.setProperty`.
const accentValues = () => (markup().match(/--da-accent:\s*([^;"']+)/g) || [])
  .map((declaration) => declaration.split(':')[1].trim().toUpperCase());

describe('Home - section order', () => {
  test('puts Our Accomplishments above What We Do', () => {
    // The gallery is the highlight, so it must not sit at the bottom of the
    // page underneath every other section.
    renderHome();
    const headings = h2Texts();
    const accomplishments = headings.indexOf('Our Accomplishments');
    const whatWeDo = headings.indexOf('What We Do');

    expect(accomplishments).toBeGreaterThanOrEqual(0);
    expect(whatWeDo).toBeGreaterThanOrEqual(0);
    expect(accomplishments).toBeLessThan(whatWeDo);
  });

  test('makes Our Accomplishments the first section after the hero', () => {
    renderHome();
    expect(h2Texts()[0]).toBe('Our Accomplishments');
  });

  test('keeps every section that survived the cleanup', () => {
    renderHome();
    [
      'Our Accomplishments',
      'What We Do',
      'Your Journey with HYT',
      'Dream Academy',
      'Impact Stories',
      'Our Reach',
    ].forEach((heading) => {
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    });
  });
});

describe('Home - the 8 HYT Thrusts section is gone', () => {
  test('renders no thrusts section at all', () => {
    renderHome();
    // The whole seam went on request: kicker, heading, sub-line, logo ramp,
    // both marquees and the "What the 8 Thrusts mean" button. The eight names
    // still exist, but only where they are explained - the About page.
    expect(countClass('thrusts-seam')).toBe(0);
    expect(screen.queryByRole('heading', { name: 'The 8 HYT Thrusts' })).toBeNull();
    expect(screen.queryByText(/See how each thrust shapes our work/i)).toBeNull();
    expect(screen.queryByRole('link', { name: /What the 8 Thrusts mean/i })).toBeNull();
  });

  test('leaves none of the seam furniture behind in the markup', () => {
    renderHome();
    [
      'thrusts-seam',
      'seam-top',
      'seam-kicker',
      'seam-ramp',
      'seam-floor',
      'seam-cta-link',
      'rib-stack',
      'ribbon-zone',
      'ribbon-track',
      'thrust-rail',
      'thrust-pill',
      'thrust-pane',
      'thrusts-grid',
      'thrust-card',
      'rib-band',
      'emblem-stage',
    ].forEach((token) => {
      expect(markup()).not.toContain(token);
    });
  });

  test('keeps the old thrust emoji out of the page', () => {
    renderHome();
    // Seven of the eight belonged to the removed tiles. 📚 is the exception: it
    // is also the "Skill Development" feature icon, so exactly one survives.
    ['⚡', '💼', '💡', '💪', '🗺️', '🌟', '✨'].forEach((emoji) => {
      expect(screen.queryByText(emoji)).toBeNull();
    });
    expect(screen.getAllByText('📚')).toHaveLength(1);
  });
});

describe('Home - the impact figures row is gone', () => {
  test('no longer renders the four-figure strip or its footnote', () => {
    renderHome();
    // The row was removed from the landing page on request. This is a guard
    // against it drifting back in: the class, the section wrapper and the
    // explanatory note should all be absent.
    expect(countIn('bento-cell')).toBe(0);
    expect(markup()).not.toContain('stats-section');
    expect(
      screen.queryByText(/young people who have completed at least one HYT programme/i)
    ).toBeNull();
  });
});

// The section carries `aria-labelledby`, so it is exposed as a real landmark
// (role="region", named by its heading). That is what lets everything below be
// scoped with `within()` rather than reaching into the DOM by hand.
const dreamAcademy = () => screen.getByRole('region', { name: 'Dream Academy' });

describe('Home - Dream Academy', () => {
  test('names the academy in a real, navigable heading', () => {
    renderHome();
    expect(screen.getByRole('heading', { name: 'Dream Academy', level: 2 })).toBeInTheDocument();
    expect(dreamAcademy()).toBeInTheDocument();
  });

  test('credits the partnership it is run with', () => {
    renderHome();
    expect(
      screen.getByText(/In partnership with Klassic Solutions Inc\./i)
    ).toBeInTheDocument();
  });

  test('keeps the four beats in the order the source copy reads', () => {
    renderHome();
    const beats = within(dreamAcademy())
      .getAllByRole('heading', { level: 3 })
      .map((node) => node.textContent.trim());

    expect(beats).toEqual([
      'About Dream Academy',
      'Training Program and Objectives',
      'Dreamer\u2019s Goals',
      'Unit Assignments',
    ]);
  });

  test('renders both panels of the training programme', () => {
    renderHome();
    const section = dreamAcademy();
    expect(
      within(section).getByRole('heading', { name: 'Training Program', level: 4 })
    ).toBeInTheDocument();
    expect(
      within(section).getByRole('heading', { name: 'Training Objectives', level: 4 })
    ).toBeInTheDocument();
  });

  test('renders all eight units, by name', () => {
    renderHome();
    const section = dreamAcademy();
    DA_UNITS.forEach(({ name }) => {
      expect(within(section).getByRole('heading', { name, level: 4 })).toBeInTheDocument();
    });
  });

  test('renders every duty of every unit - nothing lost in transcription', () => {
    renderHome();
    const expected = DA_UNITS.reduce((total, unit) => total + unit.duties.length, 0);
    // Guards the assertion itself: 9 + 4 + 5 + 4 + 5 + 3 + 5 + 7.
    expect(expected).toBe(42);
    expect(countIn('class="da-duty"')).toBe(expected);
  });

  test('gives every unit a deepened accent, never a vivid brand stop', () => {
    renderHome();
    const accents = accentValues();

    expect(accents).toHaveLength(8);
    // Each unit label is white ON its accent, and the vivid palette fails 4.5:1
    // against white - yellow #F3DB6E manages only 1.38:1. So none may appear.
    const VIVID = ['#D57156', '#E8763B', '#F3DB6E', '#279EB6', '#5BC0C8', '#B4E5F1', '#8DD0DE'];
    accents.forEach((accent) => expect(VIVID).not.toContain(accent));
  });

  test('never lets two units that share an edge look alike', () => {
    renderHome();
    const accents = accentValues();
    // Two columns, so the neighbours are the pairs across each row and the pairs
    // down each column.
    const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [2, 4], [3, 5], [4, 6], [5, 7]];
    EDGES.forEach(([a, b]) => {
      expect(accents[a]).not.toBe(accents[b]);
    });
  });

  test('uses the whole accent set rather than one flat colour', () => {
    renderHome();
    expect(new Set(accentValues()).size).toBe(Object.keys(DA_ACCENTS).length);
  });

  test('drops the old closing call to action', () => {
    renderHome();
    expect(screen.queryByRole('heading', { name: 'Ready to Start Your Journey?' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create Account' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Browse Opportunities' })).toBeNull();
    expect(markup()).not.toContain('cta-section');
    expect(markup()).not.toContain('glow-wrap');
    expect(markup()).not.toContain('glow-ring');
  });

  test('is followed by the relocated impact content, not by the footer', () => {
    renderHome();
    // Dream Academy is no longer the last thing on the page: Impact Stories and
    // Our Reach were moved here from the retired /impact page, and they sit
    // between it and the footer.
    const h2 = h2Texts();
    const dream = h2.indexOf('Dream Academy');
    expect(dream).toBeGreaterThanOrEqual(0);
    expect(h2.slice(dream + 1)).toEqual(['Impact Stories', 'Our Reach']);
  });
});

describe('Home - Impact Stories and Our Reach', () => {
  test('renders the three stories with their authors', () => {
    renderHome();
    ['Christian Jay', 'Maria Rodriguez', 'Juan Santos'].forEach((name) => {
      expect(screen.getByText(name)).toBeInTheDocument();
    });
    expect(countIn('story-card')).toBe(3);
  });

  test('renders the three reach cards', () => {
    renderHome();
    ['Youth Development', 'Partner Network', 'Community Impact'].forEach((title) => {
      expect(screen.getByRole('heading', { name: title, level: 3 })).toBeInTheDocument();
    });
    expect(countIn('reach-card')).toBe(3);
  });

  test('carries no trace of By the Numbers', () => {
    renderHome();
    // The figures ring and its six cards were dropped with the page. The data
    // for them is gone too, so nothing can render a stale figure here.
    expect(screen.queryByRole('heading', { name: 'By the Numbers' })).toBeNull();
    expect(markup()).not.toContain('impact-showcase');
    expect(markup()).not.toContain('impact-grid');
    expect(markup()).not.toContain('circular-carousel');
    ['500+', '50,000+', '95%'].forEach((figure) => {
      expect(screen.queryByText(figure)).toBeNull();
    });
  });
});
