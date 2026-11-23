/**
 * Live check: does a published OJT posting actually show its mentor?
 *
 * Clicks through from /opportunities into the first posting on the real build
 * against the real Supabase project, then reads the mentor card back.
 *
 * Usage: node _verify_mentor_card.js
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');

const BASE = 'http://127.0.0.1:4173';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots';

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
  page.on('response', (r) => {
    const u = r.url();
    if (u.includes('hyt_mentor')) console.log('RPC', r.status(), u.split('/rpc/')[1]);
  });

  try {
    await page.goto(`${BASE}/opportunities`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(1200);

    const links = page.locator('text=View details and apply');
    const n = await links.count();
    console.log('DETAIL BUTTONS:', n);

    for (let i = 0; i < Math.min(n, 4); i += 1) {
      await page.goto(`${BASE}/opportunities`, { waitUntil: 'networkidle', timeout: 60000 });
      await page.waitForTimeout(900);
      const cardTitle = await page.locator('.opportunity-card, .card').nth(i).innerText().catch(() => '');
      await page.locator('text=View details and apply').nth(i).click();
      await page.waitForTimeout(2000);

      const url = page.url();
      const title = await page.$eval('.detail-title', (el) => el.textContent.trim()).catch(() => '(no title)');
      const hasCard = await page.$('.mentor-card');
      const cardText = hasCard
        ? (await page.$eval('.mentor-card', (el) => el.innerText)).replace(/\s+/g, ' ').trim()
        : '(NO .mentor-card ELEMENT)';
      console.log(`\n== [${i}] ${url}\n   title: ${title}\n   card : ${cardText.slice(0, 320)}`);
      await page.screenshot({ path: `${OUT}/verify-mentor-${i}.png`, fullPage: false });
    }
  } catch (e) {
    console.log('ERR', String(e).slice(0, 400));
  }
  await browser.close();
})();
