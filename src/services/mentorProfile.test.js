/**
 * updateMentorProfile - the one mentor write that is not an RPC.
 *
 * Two things are worth protecting, and both were real failures:
 *
 *   1. The payload. `users` has a column-level UPDATE grant, so sending a
 *      column the grant does not cover fails the whole save - and sending
 *      `expertise` as a comma string instead of an array fails it too, because
 *      the column is `TEXT[]`.
 *
 *   2. The error. "permission denied for table users" (42501) does not mean
 *      the administrator is barred from the row; it means the column was never
 *      granted. Reporting it raw sends the reader looking for an RLS policy
 *      that is already correct, so it is translated into the file to run.
 */
jest.mock('../config/supabase', () => ({
  supabase: { from: jest.fn() },
  toCamelCase: (row) => row
}));

const { supabase } = require('../config/supabase');
const { updateMentorProfile } = require('./mentorService');

/** A chainable stand-in for the PostgREST query builder. */
const stubQuery = (result) => {
  const single = jest.fn(() => Promise.resolve(result));
  const select = jest.fn(() => ({ single }));
  const eq = jest.fn(() => ({ select }));
  const update = jest.fn(() => ({ eq }));
  const from = jest.fn(() => ({ update }));
  supabase.from = from;
  return { from, update, eq, select, single };
};

describe('updateMentorProfile', () => {
  it('sends exactly the three profile columns', async () => {
    const query = stubQuery({ data: { id: 'm1', department: 'IT Department' }, error: null });

    await updateMentorProfile('m1', {
      department: '  IT Department  ',
      specialization: 'BS Information Technology',
      expertise: 'Web development, Database design'
    });

    expect(query.from).toHaveBeenCalledWith('users');
    expect(query.update).toHaveBeenCalledWith({
      department: 'IT Department',
      specialization: 'BS Information Technology',
      // TEXT[], not a string - a comma string is rejected by Postgres.
      expertise: ['Web development', 'Database design']
    });
    expect(query.eq).toHaveBeenCalledWith('id', 'm1');
  });

  it('clears a field with null rather than an empty string', async () => {
    const query = stubQuery({ data: { id: 'm1' }, error: null });

    await updateMentorProfile('m1', { department: '', specialization: '', expertise: '' });

    expect(query.update).toHaveBeenCalledWith({
      department: null,
      specialization: null,
      expertise: []
    });
  });

  it('sends nothing when nothing was passed', async () => {
    const query = stubQuery({ data: null, error: null });

    expect(await updateMentorProfile('m1', {})).toBeNull();
    expect(query.from).not.toHaveBeenCalled();
  });

  it('turns a missing column grant into the file that fixes it', async () => {
    stubQuery({
      data: null,
      error: { code: '42501', message: 'permission denied for table users' }
    });

    await expect(updateMentorProfile('m1', { department: 'IT Department' }))
      .rejects.toThrow(/GRANT_MENTOR_PROFILE_COLUMNS\.sql/);
  });

  it('passes any other database error through untouched', async () => {
    stubQuery({ data: null, error: { code: '23514', message: 'check constraint violated' } });

    await expect(updateMentorProfile('m1', { department: 'IT Department' }))
      .rejects.toMatchObject({ code: '23514' });
  });

  it('refuses to run without a mentor id', async () => {
    await expect(updateMentorProfile('', { department: 'IT Department' }))
      .rejects.toThrow(/mentor reference/i);
  });
});
