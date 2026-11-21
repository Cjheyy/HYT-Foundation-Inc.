/**
 * Mentor profile fields - visual check.
 *
 * The admin roster gained a Profile dialog (department, major, expertise) and
 * the create form gained the same three fields. Both are form layouts that can
 * look fine in code and wrong on screen, so they get shot.
 *
 * Same stub as _capture_portal_hd.js: every Supabase request is answered
 * locally, nothing is written to the database.
 *
 * Usage: node _capture_mentor_profile.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots/mentor-profile';

const env = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
const SUPABASE_URL = (env.match(/REACT_APP_SUPABASE_URL\s*=\s*(\S+)/) || [])[1];
const SUPABASE_HOST = new URL(SUPABASE_URL).hostname;
const STORAGE_KEY = `sb-${SUPABASE_HOST.split('.')[0]}-auth-token`;

const now = Date.now();
const iso = (d) => new Date(now + d * 86400000).toISOString();

const ADMIN = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@hytfoundation.org',
  role: 'ADMIN',
  full_name: 'Hydee Tabao',
  account_type: 'admin',
  application_status: 'APPROVED',
  is_active: true,
  created_at: iso(-90)
};

const MENTOR_FULL = {
  id: '44444444-4444-4444-8444-444444444444',
  email: 'carlo.reyes@hytfoundation.org',
  role: 'MENTOR',
  full_name: 'Carlo Reyes',
  mentor_program: 'OJT',
  department: 'IT Department',
  specialization: 'BS Information Technology',
  expertise: ['Web development', 'Database design', 'API integration', 'Mentoring'],
  account_type: 'mentor',
  application_status: 'APPROVED',
  is_active: true,
  created_at: iso(-60)
};

const MENTOR_BARE = {
  id: '44444444-4444-4444-8444-555555555555',
  email: 'rhea.domingo@hytfoundation.org',
  role: 'MENTOR',
  full_name: 'Rhea Domingo',
  mentor_program: 'TRAINEE',
  department: null,
  specialization: null,
  expertise: null,
  account_type: 'mentor',
  application_status: 'APPROVED',
  is_active: true,
  created_at: iso(-40)
};

const FIXTURES = {
  users: [ADMIN, MENTOR_FULL, MENTOR_BARE],
  mentor_assignments: [],
  attendance_logs: [],
  daily_reports: [],
  absence_requests: []
};

const buildSession = (profile) => ({
  access_token: 'stub-access-token',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(now / 1000) + 3600,
  refresh_token: 'stub-refresh-token',
  user: {
    id: profile.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: profile.email,
    email_confirmed_at: iso(-60),
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { full_name: profile.full_name },
    identities: [],
    created_at: iso(-60),
    updated_at: iso(-1)
  }
});

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 2
  });

  await context.addInitScript(
    ([key, session]) => window.localStorage.setItem(key, JSON.stringify(session)),
    [STORAGE_KEY, buildSession(ADMIN)]
  );

  await context.route(`**/${SUPABASE_HOST}/**`, async (route) => {
    const request = route.request();
    const url = request.url();
    const pn = new URL(url).pathname;
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS'
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors, body: '' });
    const json = (body, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });

    if (pn.startsWith('/auth/v1/user')) return json(ADMIN);
    if (pn.startsWith('/auth/v1/token')) return json(buildSession(ADMIN));
    if (pn.startsWith('/auth/v1/logout')) return json({}, 204);
    if (pn.startsWith('/auth/v1/')) return json({});
    if (pn.startsWith('/rest/v1/rpc/')) return json({ code: 'PGRST202', message: 'function not found' }, 404);

    if (pn.startsWith('/rest/v1/')) {
      const table = pn.replace('/rest/v1/', '');
      let rows = FIXTURES[table] || [];
      const params = new URL(url).searchParams;
      for (const [key, raw] of params.entries()) {
        if (['select', 'order', 'limit', 'offset', 'apikey'].includes(key)) continue;
        if (raw.startsWith('eq.')) rows = rows.filter((row) => String(row[key]) === raw.slice(3));
      }
      const accept = request.headers().accept || '';
      if (accept.includes('vnd.pgrst.object')) {
        return rows.length ? json(rows[0]) : json({ code: 'PGRST116', message: 'no rows' }, 406);
      }
      return json(rows);
    }
    return json({});
  });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + String(err).slice(0, 160)));

  await page.goto(`${BASE}/admin/mentors`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.screenshot({ path: path.join(OUT, '1-roster.png'), fullPage: true });

  const roster = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.mentor-table tbody tr')];
    return rows.map((row) => ({
      name: (row.querySelector('.mentor-link') || {}).textContent || '',
      meta: [...row.querySelectorAll('.mentor-progress-label')].map((n) => n.textContent.trim()),
      chips: [...row.querySelectorAll('.mentor-expertise-chip')].map((n) => n.textContent.trim()),
      buttons: [...row.querySelectorAll('.mentor-row-actions button')].map((n) => n.textContent.trim())
    }));
  });
  console.log('\nroster:');
  roster.forEach((row) => console.log('  ', JSON.stringify(row)));

  // Profile dialog, first mentor.
  await page.locator('.mentor-row-actions button', { hasText: 'Profile' }).first().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, '2-profile-dialog.png') });

  const dialog = await page.evaluate(() => {
    const modal = document.querySelector('.modal');
    if (!modal) return null;
    const box = modal.getBoundingClientRect();
    return {
      title: (modal.querySelector('.modal-title') || {}).textContent,
      fields: [...modal.querySelectorAll('input, select')].map((field) => ({
        tag: field.tagName.toLowerCase(),
        value: field.value,
        label: (field.closest('.form-group')?.querySelector('.form-label') || {}).textContent || ''
      })),
      width: Math.round(box.width),
      height: Math.round(box.height)
    };
  });
  console.log('\nprofile dialog:');
  console.log('  ', JSON.stringify(dialog, null, 2));

  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  // Create-mentor dialog, to check the three new fields fit.
  await page.locator('button', { hasText: 'Create mentor' }).first().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, '3-create-dialog.png'), fullPage: true });

  const create = await page.evaluate(() => {
    const modal = document.querySelector('.modal');
    if (!modal) return null;
    const box = modal.getBoundingClientRect();
    return {
      fields: [...modal.querySelectorAll('.form-label')].map((n) => n.textContent.trim()),
      width: Math.round(box.width),
      height: Math.round(box.height),
      scrolls: modal.scrollHeight > modal.clientHeight + 1
    };
  });
  console.log('\ncreate dialog:');
  console.log('  ', JSON.stringify(create));

  console.log(`\npage errors: ${errors.length ? errors.join(' | ') : 'none'}`);
  await browser.close();
})();
