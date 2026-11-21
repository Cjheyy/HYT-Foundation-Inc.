const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');
const path = require('path');

const BASE = 'http://127.0.0.1:4173';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots';

const ROUTES = [
  { n: '01', slug: 'home', p: '/' },
  { n: '02', slug: 'about', p: '/about' },
  { n: '03', slug: 'programs', p: '/programs' },
  { n: '04', slug: 'events', p: '/events' },
  { n: '05', slug: 'opportunities', p: '/opportunities' },
  { n: '06', slug: 'impact', p: '/impact' },
  { n: '07', slug: 'contact', p: '/contact' },
  { n: '08', slug: 'login', p: '/login' },
  { n: '09', slug: 'register', p: '/register' },
  { n: '10', slug: 'forgot-password', p: '/forgot-password' },
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    locale: 'en-US',
  });

  const results = [];

  for (const r of ROUTES) {
    const page = await context.newPage();
    try {
      await page.goto(BASE + r.p, { waitUntil: 'networkidle', timeout: 60000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);
      await page.waitForTimeout(800);

      // trigger lazy-loaded images by walking down the page
      await page.evaluate(async () => {
        const step = Math.round(window.innerHeight * 0.8);
        const h = document.body.scrollHeight;
        for (let y = 0; y < h; y += step) {
          window.scrollTo(0, y);
          await new Promise((res) => setTimeout(res, 120));
        }
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(1200);
      await page.evaluate(() => {
        document.querySelectorAll('*').forEach((el) => {
          const s = getComputedStyle(el);
          if (s.overflowY === 'auto' || s.overflowY === 'scroll') el.style.overflowY = 'visible';
        });
        document.documentElement.style.scrollBehavior = 'auto';
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(500);

      const file = path.join(OUT, `${r.n}-${r.slug}.png`);
      await page.screenshot({ path: file, fullPage: true });

      const box = await page.evaluate(() => ({
        w: document.documentElement.scrollWidth,
        h: document.body.scrollHeight,
        title: document.title,
        text: (document.body.innerText || '').trim().slice(0, 90).replace(/\s+/g, ' '),
      }));
      results.push({ ...r, file, ...box });
      console.log(`OK ${r.n} ${r.slug}  css:${box.w}x${box.h}  ${box.title}`);
    } catch (e) {
      results.push({ ...r, error: String(e).slice(0, 200) });
      console.log(`ERR ${r.n} ${r.slug}: ${String(e).slice(0, 160)}`);
    }
    await page.close();
  }

  await browser.close();
  fs.writeFileSync(path.join(OUT, '_capture-log.json'), JSON.stringify(results, null, 2));
})();
