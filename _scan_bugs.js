/**
 * Bug scan for the public site.
 *
 * Not a screenshot pass - a list of things that are wrong in a way a human
 * would eventually notice: a console error, a broken asset, an image with no
 * alt, a button nobody can name out loud, two elements sharing an id, a form
 * field with no label, a link to a route that does not exist, a heading level
 * skipped on the way down.
 *
 * Everything it reports is actionable; nothing is a style preference.
 *
 * Usage: node _scan_bugs.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots/scan';

const ROUTES = [
  '/', '/about', '/programs', '/events', '/opportunities', '/impact', '/contact',
  '/login', '/register', '/forgot-password', '/reset-password'
];

const KNOWN_PREFIXES = [
  '/', '/about', '/programs', '/events', '/opportunities', '/impact', '/contact',
  '/login', '/register', '/forgot-password', '/reset-password', '/change-password',
  '/auth/confirm', '/student', '/trainee', '/mentor', '/admin'
];

const isKnown = (path) => KNOWN_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const findings = [];

  const add = (route, kind, detail) => findings.push({ route, kind, detail });

  for (const route of ROUTES) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();

    const consoleIssues = [];
    const failed = [];
    page.on('console', (msg) => {
      if (msg.type() !== 'error' && msg.type() !== 'warning') return;
      const text = msg.text();
      // Supabase RPC 404s are the harness; a real browser with a real project
      // never asks for them on a public page.
      if (/Failed to load resource/.test(text)) return;
      consoleIssues.push(`${msg.type()}: ${text.slice(0, 200)}`);
    });
    page.on('pageerror', (err) => consoleIssues.push(`pageerror: ${String(err).slice(0, 200)}`));
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('/rest/v1/') && !res.url().includes('/auth/v1/')) {
        failed.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);

    const dom = await page.evaluate(() => {
      const out = {};
      const label = (el) => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').trim();

      out.imagesNoAlt = [...document.querySelectorAll('img:not([alt])')]
        .map((el) => el.getAttribute('src') || '(inline)');

      out.unnamedControls = [...document.querySelectorAll('button, a[href], [role="button"]')]
        .filter((el) => !label(el) && !el.querySelector('img[alt]:not([alt=""])') && !el.getAttribute('aria-labelledby'))
        .map((el) => `${el.tagName.toLowerCase()}.${el.className || '(no class)'}`);

      const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
      const seen = new Set();
      const dupes = new Set();
      ids.forEach((id) => (seen.has(id) ? dupes.add(id) : seen.add(id)));
      out.duplicateIds = [...dupes];

      out.inputsNoLabel = [...document.querySelectorAll('input:not([type="hidden"]), select, textarea')]
        .filter((el) => {
          if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false;
          if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return false;
          if (el.closest('label')) return false;
          return true;
        })
        .map((el) => `${el.tagName.toLowerCase()}${el.name ? `[name="${el.name}"]` : ''}${el.id ? `#${el.id}` : ''}`);

      out.blankTargetNoRel = [...document.querySelectorAll('a[target="_blank"]')]
        .filter((el) => !/noopener|noreferrer/.test(el.rel || ''))
        .map((el) => el.href);

      out.internalLinks = [...new Set(
        [...document.querySelectorAll('a[href^="/"]')].map((el) => el.getAttribute('href'))
      )];

      const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
        .map((el) => Number(el.tagName[1]));
      out.headings = levels;
      out.h1Count = levels.filter((l) => l === 1).length;

      out.title = document.title;
      out.lang = document.documentElement.lang;
      out.horizontalOverflow = document.documentElement.scrollWidth > window.innerWidth;
      return out;
    });

    consoleIssues.forEach((d) => add(route, 'console', d));
    failed.forEach((d) => add(route, 'request', d));

    if (dom.imagesNoAlt.length) add(route, 'img-no-alt', dom.imagesNoAlt.join(', '));
    if (dom.unnamedControls.length) add(route, 'unnamed-control', dom.unnamedControls.join(', '));
    if (dom.duplicateIds.length) add(route, 'duplicate-id', dom.duplicateIds.join(', '));
    if (dom.inputsNoLabel.length) add(route, 'input-no-label', dom.inputsNoLabel.join(', '));
    if (dom.blankTargetNoRel.length) add(route, 'blank-no-rel', dom.blankTargetNoRel.join(', '));
    if (dom.h1Count !== 1) add(route, 'h1-count', `${dom.h1Count} h1 elements`);
    if (!dom.lang) add(route, 'html-lang', 'document has no lang attribute');
    if (!dom.title) add(route, 'title', 'empty document title');
    if (dom.horizontalOverflow) add(route, 'overflow', 'page scrolls sideways at 1440px');

    // Heading order: flag any jump downward of more than one level.
    let prev = 0;
    dom.headings.forEach((level) => {
      if (prev && level > prev + 1) add(route, 'heading-skip', `h${prev} -> h${level}`);
      prev = level;
    });

    // Strip the query AND the fragment: `/about#thrusts` is `/about`, and the
    // anchor is checked by the browser, not by this list.
    dom.internalLinks
      .filter((href) => !isKnown(href.split('?')[0].split('#')[0]))
      .forEach((href) => {
        add(route, 'unknown-route', href);
      });

    await context.close();
  }

  await browser.close();

  const grouped = {};
  findings.forEach((f) => {
    grouped[f.kind] = grouped[f.kind] || [];
    grouped[f.kind].push(`${f.route}  ${f.detail}`);
  });

  console.log(`\n${findings.length} finding(s)\n`);
  Object.keys(grouped).sort().forEach((kind) => {
    console.log(`\n## ${kind} (${grouped[kind].length})`);
    grouped[kind].slice(0, 30).forEach((line) => console.log(`   ${line}`));
    if (grouped[kind].length > 30) console.log(`   ... ${grouped[kind].length - 30} more`);
  });

  fs.writeFileSync(`${OUT}/scan.json`, JSON.stringify(findings, null, 2));
})().catch((err) => {
  console.error('SCAN FAILED', err);
  process.exit(1);
});
