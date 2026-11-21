/**
 * Contact page + FolderFloat capture.
 *
 * The folder is the one thing on this page that can look correct in code and
 * broken on screen: the pills are absolutely positioned ABOVE their own
 * container, so any clipped ancestor, a wrong stage padding, or an oversized
 * cloud on a narrow viewport shows up only when rendered.
 *
 * Captures the page closed and open at three widths, and reports whether the
 * pills stay inside the viewport.
 *
 * Usage: node _capture_contact.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots/contact';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'tablet', width: 834, height: 1100 },
  { name: 'mobile', width: 390, height: 844 }
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });

  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 2
    });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(String(msg.text()).slice(0, 160));
    });
    page.on('pageerror', (err) => errors.push('pageerror: ' + String(err).slice(0, 160)));

    await page.goto(`${BASE}/contact`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(1200);
    await page.evaluate(() => document.fonts && document.fonts.ready);

    // Bring the folder into view before shooting.
    await page.evaluate(() => {
      const el = document.querySelector('.folder-float');
      if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, `${vp.name}-1-closed.png`) });

    const trigger = await page.$('.folder-float__trigger');
    if (!trigger) {
      console.log(`${vp.name}: NO FOLDER FOUND`);
      await context.close();
      continue;
    }
    await trigger.click();
    // Let the rise finish, then the physics world start.
    await page.waitForTimeout(1700);
    await page.screenshot({ path: path.join(OUT, `${vp.name}-2-open.png`) });

    const report = await page.evaluate(() => {
      const pills = [...document.querySelectorAll('.folder-float__item')];
      const boxes = pills.map((p) => {
        const r = p.getBoundingClientRect();
        return { l: r.left, r: r.right, t: r.top, b: r.bottom, text: p.textContent.trim() };
      });
      const vw = window.innerWidth;
      const overflow = boxes.filter((b) => b.l < -1 || b.r > vw + 1);
      const stage = document.querySelector('.contact-folder-stage');
      const stageBox = stage ? stage.getBoundingClientRect() : null;
      return {
        pillCount: pills.length,
        open: !!document.querySelector('.folder-float[data-open]'),
        live: !!document.querySelector('.folder-float[data-live]'),
        overflowX: overflow.map((b) => `${b.text} (${Math.round(b.l)}..${Math.round(b.r)} of ${vw})`),
        stageHeight: stageBox ? Math.round(stageBox.height) : null,
        docOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1
      };
    });

    console.log(`\n${vp.name} (${vp.width}x${vp.height})`);
    console.log(`  pills=${report.pillCount} open=${report.open} physicsLive=${report.live} stageH=${report.stageHeight}`);
    console.log(`  horizontal overflow: ${report.overflowX.length ? report.overflowX.join(' | ') : 'none'}`);
    console.log(`  page scrolls sideways: ${report.docOverflowX}`);
    console.log(`  console errors: ${errors.length ? errors.join(' | ') : 'none'}`);

    await context.close();
  }

  await browser.close();
})();
