/**
 * Horizontal-overflow check at phone widths.
 *
 * A page that scrolls sideways on a phone is the single most common layout
 * defect, and it never shows up in a desktop screenshot. This reports the
 * scrollWidth vs the viewport for every public route at three widths, and names
 * the widest offending element so the fix has somewhere to start.
 *
 * Usage: node _scan_overflow.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const ROUTES = ['/', '/about', '/programs', '/events', '/opportunities', '/impact', '/contact', '/login', '/register'];
const WIDTHS = [390, 360, 320];

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const rows = [];

  for (const width of WIDTHS) {
    for (const route of ROUTES) {
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await context.newPage();
      await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);

      const data = await page.evaluate(() => {
        const vw = window.innerWidth;
        const docW = document.documentElement.scrollWidth;
        const offenders = [];
        if (docW > vw) {
          document.querySelectorAll('*').forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) return;
            if (r.right > vw + 1 || r.left < -1) {
              offenders.push({
                tag: el.tagName.toLowerCase(),
                cls: (typeof el.className === 'string' ? el.className : '').split(' ').slice(0, 2).join('.'),
                left: Math.round(r.left),
                right: Math.round(r.right)
              });
            }
          });
        }
        return { vw, docW, offenders: offenders.slice(0, 6) };
      });

      rows.push({ width, route, ...data });
      await context.close();
    }
  }

  await browser.close();

  const bad = rows.filter((r) => r.docW > r.vw);
  console.log(`\n${bad.length} of ${rows.length} page/width combinations scroll sideways\n`);
  bad.forEach((r) => {
    console.log(`${r.width}px ${r.route}  scrollWidth=${r.docW} (viewport ${r.vw}, +${r.docW - r.vw})`);
    r.offenders.forEach((o) => console.log(`      ${o.tag}.${o.cls}  x ${o.left}..${o.right}`));
  });
})().catch((err) => {
  console.error('FAILED', err);
  process.exit(1);
});
