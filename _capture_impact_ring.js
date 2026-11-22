/**
 * Our Impact ring check.
 *
 * The ring is CSS 3D: every card is a transformed box, so `getBoundingClientRect`
 * returns the *projected* size - which is the size the reader actually sees.
 * That is the number that matters here: a card of text that projects to 120px
 * wide has a 14px number and a 6px label, and is not readable no matter what
 * the stylesheet says.
 *
 * Usage: node _capture_impact_ring.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');

const BASE = process.argv[2] || 'http://localhost:3000';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots/impact-ring';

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
    page.on('pageerror', err => pageErrors.push(String(err.message || err)));
    page.on('console', msg => {
      if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 200));
    });

    await page.goto(`${BASE}/impact`, { waitUntil: 'networkidle' });
    // The ring fades its stage in when the preload settles; the intro then
    // takes 1.4s. Measure after both.
    await page.waitForSelector('.circular-carousel[data-ready]', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2200);

    const data = await page.evaluate(() => {
      const stage = document.querySelector('.impact-showcase__stage');
      const root = document.querySelector('.circular-carousel');
      const cards = [...document.querySelectorAll('.circular-carousel__card')];
      const box = el => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          x: Math.round(r.x), y: Math.round(r.y),
          w: Math.round(r.width), h: Math.round(r.height),
          right: Math.round(r.right), bottom: Math.round(r.bottom)
        };
      };
      // The front card is the one whose projected box is widest and most
      // upright; index 0 starts at the front because the ring starts at 0.
      const front = cards[0];
      const frontTile = front?.querySelector('.circular-carousel__tile--content');
      const value = front?.querySelector('.impact-stat__value');
      const label = front?.querySelector('.impact-stat__label');
      const stageBox = box(stage);
      const frontBox = box(frontTile);
      const scale = frontBox && stageBox ? frontBox.w / 300 : 0;
      return {
        hasRoot: !!root,
        ready: root?.hasAttribute('data-ready') || false,
        stage: stageBox,
        frontCard: frontBox,
        projectedScale: Number(scale.toFixed(3)),
        valueFont: value ? getComputedStyle(value).fontSize : '',
        labelFont: label ? getComputedStyle(label).fontSize : '',
        // What the reader actually sees once the ring's fit scale is applied.
        valuePxOnScreen: value ? Math.round(parseFloat(getComputedStyle(value).fontSize) * scale) : 0,
        labelPxOnScreen: label ? Math.round(parseFloat(getComputedStyle(label).fontSize) * scale) : 0,
        cardCount: cards.length,
        ringHidden: !!stage && getComputedStyle(stage).display === 'none',
        gridShown: getComputedStyle(document.querySelector('.impact-grid')).display !== 'none',
        gridCards: document.querySelectorAll('.impact-grid .impact-stat').length,
        label: front?.getAttribute('aria-label') || '',
        live: document.querySelector('.circular-carousel__live')?.textContent || '',
        stageBg: stage ? getComputedStyle(stage.closest('section')).backgroundColor : '',
        docWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth
      };
    });

    // Keyboard: focus the ring and step once, then confirm the announcement
    // moved. A ring that cannot be driven from the keyboard is a picture.
    await page.evaluate(() => document.querySelector('.circular-carousel')?.focus());
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(1200);
    const afterKey = await page.evaluate(() => document.querySelector('.circular-carousel__live')?.textContent || '');

    // Drag 200px to the left.
    if (data.stage) {
      const cx = data.stage.x + data.stage.w / 2;
      const cy = data.stage.y + data.stage.h / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      for (let i = 1; i <= 8; i += 1) {
        await page.mouse.move(cx - i * 25, cy);
        await page.waitForTimeout(16);
      }
      await page.mouse.up();
      await page.waitForTimeout(1400);
    }
    const afterDrag = await page.evaluate(() => document.querySelector('.circular-carousel__live')?.textContent || '');

    await page.evaluate(() => {
      const el = document.querySelector('.impact-showcase');
      if (el) el.scrollIntoView({ block: 'center' });
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${vp.name}.png` });

    report.push({
      viewport: `${vp.width}x${vp.height}`,
      ...data,
      liveAfterKey: afterKey,
      liveAfterDrag: afterDrag,
      keyboardMoved: afterKey !== data.live,
      dragMoved: afterDrag !== afterKey,
      sidewaysScroll: data.docWidth > data.viewportWidth,
      pageErrors,
      consoleErrors
    });

    await context.close();
  }

  await browser.close();
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch(err => {
  console.error('CAPTURE FAILED', err);
  process.exit(1);
});
