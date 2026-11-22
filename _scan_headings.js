/**
 * Heading outline for each public route.
 *
 * The scanner flagged nine h1 -> h3 and h2 -> h4 jumps. A jump is only a real
 * problem when the skipped level is doing structural work; when a card title is
 * an h3 under an h1 because there is no section heading between them, the fix
 * is a heading, not a demotion. So this prints the outline with text and lets
 * the jump be judged.
 *
 * Usage: node _scan_headings.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const ROUTES = ['/about', '/programs', '/events', '/opportunities', '/contact', '/login', '/register', '/forgot-password', '/reset-password'];

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const route of ROUTES) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const outline = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')]
      .map((el) => `${el.tagName.toLowerCase()}  ${(el.textContent || '').trim().slice(0, 60)}  .${el.className.split(' ')[0] || ''}`));
    console.log(`\n### ${route}`);
    outline.forEach((line) => console.log(`  ${line}`));
    await context.close();
  }
  await browser.close();
})().catch((err) => {
  console.error('FAILED', err);
  process.exit(1);
});
