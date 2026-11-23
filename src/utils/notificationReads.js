/**
 * Read receipts that survive a refresh and a different device.
 *
 * The bell mixes two kinds of item: real rows (an announcement) and derived
 * ones (a published listing nobody has acknowledged). Both need to be
 * markable, so a receipt is stored against a stable string key rather than a
 * foreign key:
 *
 *   announcement:<uuid>
 *   listing:event:<uuid>
 *   listing:opportunity:<uuid>
 *   listing:program:<uuid>
 *
 * WHY THE TABLE MAY NOT EXIST
 *
 * `public.notification_reads` is created by
 * db/migrations/OJT_SLOTS_MENTOR_PROFILE_AND_NOTIFICATION_READS.sql. A
 * deployment that has not run that file must keep working, so every call here
 * degrades to "no remote receipts" instead of throwing. The localStorage cache
 * in createSeenStore still gives that browser a working bell; it just will not
 * sync across devices until the migration is run.
 */
import { supabase } from '../config/supabase';

const isMissingTableError = (error) => {
  if (!error) return false;
  const code = String(error.code || '');
  const message = String(error.message || '');
  // 42P01 = undefined_table, PGRST205 = not in the PostgREST schema cache.
  return code === '42P01' || code === 'PGRST205' || /relation .* does not exist|could not find the table/i.test(message);
};

/** Every receipt this user has, as raw keys. Returns [] when unavailable. */
export async function loadNotificationReads(userId) {
  if (!userId || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from('notification_reads')
      .select('notification_key')
      .eq('user_id', userId);
    if (error) {
      if (!isMissingTableError(error)) console.warn('[notifications] read receipts unavailable', error);
      return [];
    }
    return (data || []).map((row) => row.notification_key).filter(Boolean);
  } catch (error) {
    return [];
  }
}

/**
 * Store receipts. Idempotent: the primary key is (user_id, notification_key),
 * so re-marking something already read is a no-op rather than a duplicate.
 */
export async function saveNotificationReads(userId, keys) {
  if (!userId || !supabase) return;
  const rows = Array.from(new Set((keys || []).filter(Boolean)))
    .map((notification_key) => ({ user_id: userId, notification_key }));
  if (rows.length === 0) return;

  try {
    const { error } = await supabase
      .from('notification_reads')
      .upsert(rows, { onConflict: 'user_id,notification_key', ignoreDuplicates: true });
    if (error && !isMissingTableError(error)) {
      console.warn('[notifications] could not store read receipts', error);
    }
  } catch (error) {
    /* A failed receipt must never break the panel. */
  }
}

/**
 * Adapter shape expected by `createSeenStore`. `keyPrefix` keeps the two
 * stores (announcements and listings) from colliding on the same UUID.
 */
export const createRemoteReads = (keyPrefix) => ({
  keyPrefix,
  load: async (userId) => {
    const keys = await loadNotificationReads(userId);
    return keys
      .filter((key) => key.startsWith(keyPrefix))
      .map((key) => key.slice(keyPrefix.length));
  },
  save: (userId, ids) => saveNotificationReads(
    userId,
    (ids || []).map((id) => `${keyPrefix}${id}`)
  )
});
