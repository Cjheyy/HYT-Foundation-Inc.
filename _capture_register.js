const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const path = require('path');

const BASE = 'http://127.0.0.1:4173';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    locale: 'en-US',
  });
  const page = await context.newPage();

  await page.goto(BASE + '/register', { waitUntil: 'networkidle', timeout: 60000 });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.waitForTimeout(1000);

  // keep the "choose your path" modal as its own shot
  await page.screenshot({ path: path.join(OUT, '09b-register-choose-path.png'), fullPage: true });
  console.log('saved 09b (modal state)');

  // dismiss the modal: Escape, then click any close affordance, then backdrop
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  if (await page.locator('[role="dialog"]').count()) {
    const closers = page.locator('[role="dialog"] button');
    const n = await closers.count();
    for (let i = n - 1; i >= 0; i--) {
      const txt = ((await closers.nth(i).innerText()) || '').trim();
      const aria = (await closers.nth(i).getAttribute('aria-label')) || '';
      if (/close|cancel|×|x/i.test(txt + ' ' + aria)) {
        await closers.nth(i).click({ timeout: 3000 }).catch(() => {});
        break;
      }
    }
  }
  await page.waitForTimeout(500);
  if (await page.locator('[role="dialog"]').count()) {
    await page.mouse.click(20, 450);
    await page.waitForTimeout(400);
  }

  const stillOpen = await page.locator('[role="dialog"]').count();
  console.log('dialog still open:', stillOpen);

  if (!stillOpen) {
    await page.evaluate(async () => {
      const step = Math.round(window.innerHeight * 0.8);
      const h = document.body.scrollHeight;
      for (let y = 0; y < h; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 120));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(OUT, '09-register.png'), fullPage: true });
    console.log('saved 09 (clean register page)');
  }

  await browser.close();
})();
