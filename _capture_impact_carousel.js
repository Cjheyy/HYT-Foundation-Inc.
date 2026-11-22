/**
 * Our Impact carousel check.
 *
 * The carousel draws into a WebGL canvas and positions its caption against the
 * same box, so the two ways it can go wrong are (a) the canvas never starts and
 * (b) the caption is clipped by the stage or overlaps the cards. It also has to
 * keep the page from scrolling sideways, because it is a wide element by
 * nature.
 *
 * Usage: node _capture_impact_carousel.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');

const BASE = process.argv[2] || 'http://localhost:3000';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots/impact-carousel';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'laptop', width: 1280, height: 900 },
  { name: 'tablet', width: 834, height: 1100 },
  { name: 'mobile', width: 390, height: 844 }
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const report = [];

  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 2
    });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err.message || err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 200));
    });

    await page.goto(`${BASE}/impact`, { waitUntil: 'networkidle' });
    // The caption is revealed when the intro finishes, which is ~2.1s for
    // `intro="rise"`. Measuring before that reads null and proves nothing.
    await page.waitForSelector('.impact-showcase__caption', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(600);

    const before = await page.evaluate(() => {
      const stage = document.querySelector('.impact-showcase__stage');
      const carousel = document.querySelector('.flex-carousel');
      const canvas = carousel ? carousel.querySelector('canvas') : null;
      const caption = document.querySelector('.impact-showcase__caption');
      const title = document.querySelector('.impact-showcase__caption-title');
      const live = document.querySelector('.flex-carousel__live');
      const box = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          x: Math.round(r.x), y: Math.round(r.y),
          w: Math.round(r.width), h: Math.round(r.height),
          bottom: Math.round(r.bottom)
        };
      };
      const stageBox = box(stage);
      const captionBox = box(caption);
      return {
        hasStage: !!stage,
        hasCarousel: !!carousel,
        hasCanvas: !!canvas,
        canvasPixels: canvas ? `${canvas.width}x${canvas.height}` : null,
        fallback: !!document.querySelector('.flex-carousel__fallback-row'),
        stage: stageBox,
        caption: captionBox,
        captionTitle: title ? title.textContent.trim() : '',
        captionColor: title ? getComputedStyle(title).color : '',
        captionClipped: !!(stageBox && captionBox && captionBox.y < stageBox.bottom),
        captionBelowStage: !!(stageBox && captionBox && captionBox.y >= stageBox.bottom),
        live: live ? live.textContent : '',
        gridCards: document.querySelectorAll('.impact-card').length,
        docWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth
      };
    });

    // Keyboard: focus the region, press ArrowRight, and confirm the announced
    // slide moved. This is the only way to prove the component is live rather
    // than a painted picture of a carousel.
    await page.evaluate(() => document.querySelector('.flex-carousel')?.focus());
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(900);
    const afterKey = await page.evaluate(() => {
      const live = document.querySelector('.flex-carousel__live');
      const title = document.querySelector('.impact-showcase__caption-title');
      return { live: live ? live.textContent : '', title: title ? title.textContent.trim() : '' };
    });

    // Drag: 180px to the left should advance the row.
    const stageBox = before.stage;
    if (stageBox) {
      const cx = stageBox.x + stageBox.w / 2;
      const cy = stageBox.y + Math.min(140, stageBox.h / 2);
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      for (let i = 1; i <= 6; i += 1) {
        await page.mouse.move(cx - i * 30, cy);
        await page.waitForTimeout(16);
      }
      await page.mouse.up();
      await page.waitForTimeout(900);
    }
    const afterDrag = await page.evaluate(() => {
      const live = document.querySelector('.flex-carousel__live');
      return live ? live.textContent : '';
    });

    await page.evaluate(() => {
      const el = document.querySelector('.impact-showcase');
      if (el) el.scrollIntoView({ block: 'center' });
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${vp.name}.png` });

    report.push({
      viewport: `${vp.width}x${vp.height}`,
      ...before,
      liveAfterArrowKey: afterKey.live,
      titleAfterArrowKey: afterKey.title,
      liveAfterDrag: afterDrag,
      keyboardMoved: afterKey.live !== before.live,
      dragMoved: afterDrag !== afterKey.live,
      sidewaysScroll: before.docWidth > before.viewportWidth,
      pageErrors,
      consoleErrors
    });

    await context.close();
  }

  await browser.close();
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch((err) => {
  console.error('CAPTURE FAILED', err);
  process.exit(1);
});
