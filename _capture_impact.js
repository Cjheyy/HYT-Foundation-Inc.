/**
 * Our Impact capture.
 *
 * The stats band was restyled to a reference: a light field, white cards, a
 * number that leads and a small label under it. What can go wrong is layout -
 * a card that is taller than its neighbours, a number that wraps, the grid
 * collapsing to one column on a tablet, a card whose empty icon still takes a
 * line and pushes its content off centre.
 *
 * Usage: node _capture_impact.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots/impact';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 1200 },
  { name: 'laptop', width: 1280, height: 1000 },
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
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err.message || err)));

    await page.goto(`${BASE}/impact`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);

    const data = await page.evaluate(() => {
      const grid = document.querySelector('.impact-grid');
      const cards = [...document.querySelectorAll('.impact-card')];
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
      };
      const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0;
      return {
        cols,
        cards: cards.map((card) => {
          const value = card.querySelector('.impact-card-value');
          const label = card.querySelector('.impact-card-label');
          return {
            text: value ? value.textContent : '',
            card: box(card),
            valueHeight: value ? value.offsetHeight : 0,
            valueColor: value ? getComputedStyle(value).color : '',
            labelColor: label ? getComputedStyle(label).color : '',
            bg: getComputedStyle(card).backgroundColor
          };
        }),
        sectionBg: grid && grid.closest('section') ? getComputedStyle(grid.closest('section')).backgroundColor : '',
        docWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth
      };
    });

    const heights = [...new Set(data.cards.map((c) => Math.round(c.card.h)))];
    const gridTop = Math.min(...data.cards.map((c) => c.card.y));
    const gridBottom = Math.max(...data.cards.map((c) => c.card.bottom));

    await page.screenshot({
      path: `${OUT}/${vp.name}.png`,
      clip: { x: 0, y: Math.max(0, gridTop - 60), width: vp.width, height: gridBottom - gridTop + 120 }
    });

    report.push({
      viewport: `${vp.width}x${vp.height}`,
      columns: data.cols,
      cardHeights: heights,
      valueColor: data.cards[0].valueColor,
      labelColor: data.cards[0].labelColor,
      cardBg: data.cards[0].bg,
      sectionBg: data.sectionBg,
      sidewaysScroll: data.docWidth > data.viewportWidth,
      pageErrors: errors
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
