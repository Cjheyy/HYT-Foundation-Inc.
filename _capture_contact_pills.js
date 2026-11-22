/**
 * Contact folder capture - the pills, not the dialogs.
 *
 * The folder is a physics toy: five absolutely positioned buttons laid out in
 * rows above a 3D flap, then handed to matter-js once the entrance finishes.
 * Everything that can go wrong is geometric - a pill that leaves the viewport,
 * two pills resting on top of each other, the cloud riding up over the
 * paragraph, a stage whose reserved headroom no longer matches the cloud - and
 * none of it is visible in the markup.
 *
 * So this shoots the open folder at three widths and reports the numbers.
 *
 * Usage: node _capture_contact_pills.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots/contact-pills';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 1100 },
  { name: 'laptop', width: 1280, height: 900 },
  { name: 'tablet', width: 834, height: 1100 },
  { name: 'mobile', width: 390, height: 844 },
  { name: 'small', width: 360, height: 780 }
];

const PILLS = ['Email Us', 'Call Us', 'Location', 'Office Hours', 'Send a Message'];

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

    await page.goto(`${BASE}/contact`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);

    // Open the folder by clicking the flap, then let the entrance and the
    // handover to matter-js settle. 2.2s is openDuration + stagger*n + margin.
    await page.locator('.folder-float__trigger').click();
    await page.waitForTimeout(2200);

    const geometry = await page.evaluate((labels) => {
      const rect = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
      };
      const pills = labels.map((label) => {
        const el = [...document.querySelectorAll('.folder-float__item')]
          .find((node) => node.textContent.trim() === label);
        if (!el) return { label, missing: true };
        // offsetWidth/offsetHeight are the UNTRANSFORMED box. The pills are
        // rotated a few degrees and scaled by the hover rule, and
        // getBoundingClientRect reports the rotated envelope - which is how a
        // 44px pill measures 52px and two neighbours "overlap" by a pixel.
        return { label, ...rect(el), w: el.offsetWidth, h: el.offsetHeight };
      });

      const stage = document.querySelector('.contact-folder-stage');
      const intro = document.querySelector('.contact-stage-text');
      const folder = document.querySelector('.folder-float');
      const hint = document.querySelector('.contact-stage-hint');

      // Overlap between any two pills: a positive area means they are stacked.
      const overlaps = [];
      for (let i = 0; i < pills.length; i += 1) {
        for (let j = i + 1; j < pills.length; j += 1) {
          const a = pills[i];
          const b = pills[j];
          if (a.missing || b.missing) continue;
          const ox = Math.min(a.right, b.right) - Math.max(a.x, b.x);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
          // 3px of slack: the pills are tilted, so their rotated envelopes can
          // touch without the rectangles themselves touching.
          if (ox > 3 && oy > 3) overlaps.push(`${a.label} / ${b.label} = ${Math.round(ox)}x${Math.round(oy)}`);
        }
      }

      return {
        pills,
        overlaps,
        stage: stage ? rect(stage) : null,
        intro: intro ? rect(intro) : null,
        folder: folder ? rect(folder) : null,
        hint: hint ? rect(hint) : null,
        docWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        minHeight: Math.min(...pills.filter((p) => !p.missing).map((p) => p.h))
      };
    }, PILLS);

    const outOfView = geometry.pills.filter((p) => !p.missing && (p.x < 0 || p.right > vp.width));
    const rows = [...new Set(geometry.pills.filter((p) => !p.missing).map((p) => Math.round(p.y)))].length;
    const aboveIntro = geometry.intro
      ? Math.min(...geometry.pills.filter((p) => !p.missing).map((p) => p.y)) - geometry.intro.bottom
      : null;

    await page.screenshot({
      path: `${OUT}/${vp.name}-open.png`,
      clip: {
        x: 0,
        y: Math.max(0, Math.min(...geometry.pills.filter((p) => !p.missing).map((p) => p.y)) - 40),
        width: vp.width,
        height: Math.min(vp.height, (geometry.hint ? geometry.hint.bottom : 600) + 40)
      }
    });

    report.push({
      viewport: `${vp.width}x${vp.height}`,
      rows,
      pillHeight: geometry.minHeight,
      widestPill: Math.round(Math.max(...geometry.pills.filter((p) => !p.missing).map((p) => p.w))),
      cloudWidth: Math.round(
        Math.max(...geometry.pills.filter((p) => !p.missing).map((p) => p.right))
        - Math.min(...geometry.pills.filter((p) => !p.missing).map((p) => p.x))
      ),
      gapAboveIntro: aboveIntro === null ? null : Math.round(aboveIntro),
      outOfView: outOfView.map((p) => p.label),
      overlaps: geometry.overlaps,
      sidewaysScroll: geometry.docWidth > geometry.viewportWidth,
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
