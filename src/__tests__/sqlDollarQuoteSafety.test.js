import fs from 'fs';
import path from 'path';

/**
 * The dollar-quote contract for the SQL in `db/`.
 *
 * Every migration in this project is pasted into the Supabase SQL Editor by
 * hand, and that editor decides where a statement ends by pairing `$$`
 * delimiters as it scans the raw text. It does NOT skip comments while doing
 * it. So a comment that contains two dollar signs - typically because it is
 * explaining the anonymous-block syntax it was written to avoid - is read as an
 * OPENING delimiter, and every real delimiter after it is then off by one.
 *
 * That is not hypothetical. `db/migrations/OJT_MENTOR_AND_REPORT_APPROVAL.sql`
 * shipped with exactly one such comment, which turned this:
 *
 *   AS $$
 *   DECLARE
 *     report_row public.daily_reports%ROWTYPE;
 *   ...
 *
 * into ordinary SQL, split at its semicolons, and the run failed with:
 *
 *   ERROR 42P01: relation "report_row" does not exist
 *
 * - because `report_row.user_id` had become a table reference. The SQL itself
 * was correct the whole time; the delimiter count was not.
 *
 * Two invariants, both checked against the real files:
 *
 *   1. No dollar sign appears on a comment-only line. Prose must not be able to
 *      move a delimiter.
 *   2. Every file's total `$$` count is even. A dollar-quoted body always
 *      closes, so an odd count means a delimiter is unaccounted for - and the
 *      editor will pair it with something that is not a delimiter at all.
 *
 * Neither can be caught by a DOM test or by the compiler: these are data files
 * that nothing in `src/` imports.
 */

const ROOT = process.cwd();
const DB = path.join(ROOT, 'db');

/** Every .sql file under db/, recursively. */
const sqlFiles = (dir) => {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sqlFiles(full);
    return entry.name.toLowerCase().endsWith('.sql') ? [full] : [];
  });
};

const files = sqlFiles(DB);

/** The text of a line after its `--`, if the line is a comment. */
const commentText = (line) => {
  const index = line.indexOf('--');
  if (index === -1) return null;
  // Only a comment-only line matters here: a trailing comment after real SQL
  // cannot open a quote, because the scanner is already inside a statement.
  return line.slice(0, index).trim() === '' ? line.slice(index) : null;
};

describe('SQL dollar-quote delimiters', () => {
  test('there are SQL files to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  test('no comment contains a dollar sign', () => {
    const offenders = [];

    files.forEach((file) => {
      const relative = path.relative(ROOT, file).replace(/\\/g, '/');
      fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, index) => {
        const comment = commentText(line);
        if (comment && comment.includes('$')) {
          offenders.push(`${relative}:${index + 1}  ${comment.trim()}`);
        }
      });
    });

    expect(offenders).toEqual([]);
  });

  test('every file has an even number of dollar-quote delimiters', () => {
    const offenders = [];

    files.forEach((file) => {
      const text = fs.readFileSync(file, 'utf8');
      const count = (text.match(/\$\$/g) || []).length;
      if (count % 2 !== 0) {
        offenders.push(`${path.relative(ROOT, file).replace(/\\/g, '/')}: ${count}`);
      }
    });

    expect(offenders).toEqual([]);
  });
});
