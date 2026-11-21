/**
 * Contact dialogs capture.
 *
 * The folder refactor moved every contact detail behind a dialog, so the thing
 * that can look correct in code and wrong on screen is the dialog itself: a
 * value that refuses to wrap and pushes the sheet past the viewport, a footer
 * that lands under the fold on a phone, a status pill that never resolves.
 *
 * For each of the five pills it opens the dialog, shoots it, and reports the
 * geometry that would reveal those failures.
 *
 * Usage: node _capture_contact_modals.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots/contact-modals';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'tablet', width: 834, height: 1100 },
  { name: 'mobile', width: 390, height: 844 }
];

const PILLS = ['Email Us', 'Call Us', 'Location', 'Office Hours', 'Send a Message'];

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
    page.on('pageerror', (err) => errors.push('pageerror: ' + String(err).slice(0, 160)));

    await page.goto(`${BASE}/contact`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(1000);
    await page.evaluate(() => document.fonts && document.fonts.ready);

    // The stage, centred, is the whole page now. Shoot it once before any
    // dialog opens so the "removed the cards" claim is visible in a file.
    await page.evaluate(() => {
      const el = document.querySelector('.contact-stage');
      if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `${vp.name}-0-stage.png`) });

    const stageReport = await page.evaluate(() => {
      const stage = document.querySelector('.contact-stage');
      const box = stage.getBoundingClientRect();
      const centre = box.left + (box.width / 2);
      const vw = window.innerWidth;
      return {
        cards: document.querySelectorAll('.contact-detail-card').length,
        grid: document.querySelectorAll('.contact-grid').length,
        centreOffset: Math.round(centre - (vw / 2)),
        hint: (document.querySelector('.contact-stage-hint') || {}).textContent || '',
        docOverflowX: document.documentElement.scrollWidth > vw + 1
      };
    });

    console.log(`\n${vp.name} (${vp.width}x${vp.height})`);
    console.log(`  stage: staticCards=${stageReport.cards} oldGrid=${stageReport.grid} centreOffset=${stageReport.centreOffset}px sidewaysScroll=${stageReport.docOverflowX}`);
    console.log(`  hint: ${stageReport.hint.trim()}`);

    for (let index = 0; index < PILLS.length; index += 1) {
      const label = PILLS[index];
      const trigger = await page.$('.folder-float__trigger');
      if (!trigger) { console.log(`  ${label}: NO FOLDER`); break; }
      await trigger.click();
      await page.waitForTimeout(1400);

      const pill = page.locator('.folder-float__item', { hasText: label }).first();
      await pill.click();
      await page.waitForTimeout(700);

      const report = await page.evaluate(() => {
        const modal = document.querySelector('.modal');
        if (!modal) return null;
        const box = modal.getBoundingClientRect();
        const title = (document.querySelector('.modal-title') || {}).textContent || '';
        const body = document.querySelector('.modal-body');
        return {
          title,
          width: Math.round(box.width),
          height: Math.round(box.height),
          left: Math.round(box.left),
          top: Math.round(box.top),
          vw: window.innerWidth,
          vh: window.innerHeight,
          scrollable: body ? body.scrollHeight > body.clientHeight + 1 : false,
          status: (document.querySelector('.contact-status-headline') || {}).textContent || '',
          mapsLinks: document.querySelectorAll('a[href*="google.com/maps"]').length,
          copyButtons: document.querySelectorAll('.contact-dialog-actions button').length
        };
      });

      const slug = label.toLowerCase().replace(/[^a-z]+/g, '-');
      await page.screenshot({ path: path.join(OUT, `${vp.name}-${index + 1}-${slug}.png`) });

      if (!report) {
        console.log(`  ${label}: DIALOG DID NOT OPEN`);
        continue;
      }
      const fitsX = report.left >= -1 && report.left + report.width <= report.vw + 1;
      console.log(
        `  ${label}: "${report.title}" ${report.width}x${report.height} at (${report.left},${report.top})`
        + ` fitsX=${fitsX} bodyScrolls=${report.scrollable}`
        + (report.status ? ` status="${report.status}"` : '')
        + (report.mapsLinks ? ` mapsLinks=${report.mapsLinks}` : '')
      );

      // Close: Escape is the documented path and also proves the trap works.
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      const closed = await page.evaluate(() => !document.querySelector('.modal'));
      if (!closed) console.log(`  ${label}: ESCAPE DID NOT CLOSE THE DIALOG`);
    }

    console.log(`  page errors: ${errors.length ? errors.join(' | ') : 'none'}`);
    await context.close();
  }

  await browser.close();
})();
