/**
 * Contract checks for the mentor onboarding migration.
 *
 * These are source-level assertions on purpose. The behaviour they describe
 * lives in Postgres, which this suite cannot reach, and the two failure modes
 * they guard against are both silent:
 *
 *   * the migration is not applied, so `programs.mentor_id` never exists and a
 *     Trainee Posting can never carry a mentor - while the UI happily shows an
 *     empty dropdown that saves nothing;
 *   * the column is added but not added to SAFE_USER_COLUMNS, so every `users`
 *     read quietly falls back to `select('*')` and `mustChangePassword` is
 *     undefined - which reads exactly like "no password change required".
 *
 * The dollar-quote safety of the file itself is covered separately by
 * sqlDollarQuoteSafety.test.js, which scans every file under db/.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

describe('MENTOR_ONBOARDING.sql', () => {
  const sql = read('db/migrations/MENTOR_ONBOARDING.sql');

  it('adds the temporary-password flag, defaulting to FALSE', () => {
    expect(sql).toMatch(/ALTER TABLE public\.users\s+ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE/i);
  });

  it('adds the mentor column to Trainee Postings', () => {
    expect(sql).toMatch(/ALTER TABLE public\.programs\s+ADD COLUMN IF NOT EXISTS mentor_id UUID REFERENCES public\.users\(id\)/i);
  });

  it('is additive only - no drops, no deletes', () => {
    expect(sql).not.toMatch(/\bDROP\s+(TABLE|COLUMN|FUNCTION|POLICY)\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
  });

  it('guards the admin-only RPC and leaves the self-service one to the caller only', () => {
    // Setting the flag is an admin action; clearing it must be possible for the
    // account holder, or the screen would be a dead end.
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.hyt_require_password_change/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.hyt_clear_must_change_password/);
    expect(sql).toMatch(/IF NOT public\.is_hyt_admin\(\) THEN/);
  });

  it('ends with a verification query, so a partial run is visible', () => {
    expect(sql).toMatch(/SELECT check_name AS "check", ok AS "result"/);
  });
});

describe('SAFE_USER_COLUMNS', () => {
  const source = read('src/services/supabaseService.js');

  it('selects must_change_password, or the guard never fires', () => {
    const block = source.slice(
      source.indexOf('export const SAFE_USER_COLUMNS'),
      source.indexOf('].join', source.indexOf('export const SAFE_USER_COLUMNS'))
    );
    expect(block).toContain('must_change_password');
  });
});

describe('mentor account creation', () => {
  const source = read('src/services/mentorService.js');

  it('sends the confirmation link to the app callback, not the Supabase default', () => {
    expect(source).toMatch(/emailRedirectTo: `\$\{siteUrl\}\/auth\/confirm`/);
  });

  it('detects an existing email that Supabase reports as a stub user', () => {
    // An empty `identities` array is how Supabase obfuscates "already
    // registered" when confirmations are on. Without this check the caller
    // promotes an id that belongs to nobody.
    expect(source).toMatch(/identities\.length === 0/);
  });

  it('marks the account as being on a temporary password', () => {
    expect(source).toMatch(/await requirePasswordChange\(userId\)/);
  });
});
