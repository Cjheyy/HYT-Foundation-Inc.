/**
 * A generic per-user "I have already seen these ids" store.
 *
 * The database has no read-receipt table for anything the portal shows, so the
 * flag lives in localStorage.  Everything is wrapped so a browser that blocks
 * storage (private mode, quota errors) degrades to an in-memory store for the
 * session instead of throwing - a notification list is not worth an exception.
 *
 * Cross-component sync: the bell (AttentionCenter, mounted in the layout) and
 * the page it links to are on screen at the same time, so a write broadcasts on
 * a window event to re-render both.
 *
 * `announcementReads.js` predates this and keeps its own copy; it is left alone
 * rather than rewritten, because it is covered by tests and works.  New stores
 * should be built with `createSeenStore`.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';

const subscribersByEvent = new Map();
let memoryStore = {};

const hasLocalStorage = () => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const probe = '__hyt_seen_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
};

export function createSeenStore({
  prefix,
  changeEvent,
  max = 500,
  remote = null
}) {
  const storageKey = (userId) => `${prefix}${userId || 'anonymous'}`;

  const readRaw = (userId) => {
    const key = storageKey(userId);
    try {
      if (hasLocalStorage()) return window.localStorage.getItem(key);
    } catch {
      /* fall through to the in-memory copy */
    }
    return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : null;
  };

  const writeRaw = (userId, value) => {
    const key = storageKey(userId);
    try {
      if (hasLocalStorage()) {
        window.localStorage.setItem(key, value);
        return;
      }
    } catch {
      /* fall through to the in-memory copy */
    }
    memoryStore = { ...memoryStore, [key]: value };
  };

  /** Ids the user has already seen.  Never throws. */
  const getSeenIds = (userId) => {
    const raw = readRaw(userId);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((id) => typeof id === 'string' && id);
    } catch {
      return [];
    }
  };

  const notify = (userId) => {
    const subscribers = subscribersByEvent.get(changeEvent);
    if (subscribers) {
      subscribers.forEach((listener) => {
        try {
          listener({ userId });
        } catch {
          /* one bad subscriber must not block the write */
        }
      });
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(changeEvent, { detail: { userId } }));
    }
  };

  const persist = (userId, ids) => {
    const unique = Array.from(new Set((ids || []).filter(Boolean))).slice(-max);
    writeRaw(userId, JSON.stringify(unique));
    notify(userId);
    // Mirror to the database when a remote adapter is configured. Deliberately
    // fire-and-forget: the badge has to move the instant the button is pressed,
    // and a failed write must not roll the UI back. The next load re-merges
    // whatever actually landed.
    if (remote && typeof remote.save === 'function') {
      try {
        remote.save(userId, unique);
      } catch (error) {
        /* receipts are best-effort; never surface this to the user */
      }
    }
    return unique;
  };

  /**
   * Pull the database's receipts for this user and merge them into the local
   * cache. Read-only in the other direction: a key the database has never seen
   * is left unread, which is the correct answer for a fresh browser.
   */
  const hydrateFromRemote = async (userId) => {
    if (!remote || typeof remote.load !== 'function' || !userId) return;
    let keys = [];
    try {
      keys = await remote.load(userId);
    } catch (error) {
      return;
    }
    if (!Array.isArray(keys) || keys.length === 0) return;

    const merged = Array.from(new Set([...getSeenIds(userId), ...keys]));
    if (merged.length === getSeenIds(userId).length) return;
    writeRaw(userId, JSON.stringify(merged.slice(-max)));
    notify(userId);
  };

  const markSeen = (userId, id) => {
    if (!id) return getSeenIds(userId);
    return persist(userId, [...getSeenIds(userId), id]);
  };

  const markManySeen = (userId, ids) => persist(userId, [...getSeenIds(userId), ...(ids || [])]);

  const clearSeen = (userId) => persist(userId, []);

  /**
   * Subscribe a component to the seen set for `userId`.
   * Returns { seenIds: Set, markSeen, markAllSeen }.
   */
  function useSeenIds(userId) {
    const [ids, setIds] = useState(() => getSeenIds(userId));

    useEffect(() => {
      setIds(getSeenIds(userId));
      // Merge in whatever this account marked read on another device. The
      // local cache paints first so there is no empty frame while it loads.
      hydrateFromRemote(userId);

      const sync = (detail) => {
        if (detail?.userId && userId && detail.userId !== userId) return;
        setIds(getSeenIds(userId));
      };
      const onWindowEvent = (event) => sync(event?.detail);

      if (!subscribersByEvent.has(changeEvent)) subscribersByEvent.set(changeEvent, new Set());
      subscribersByEvent.get(changeEvent).add(sync);
      if (typeof window !== 'undefined') window.addEventListener(changeEvent, onWindowEvent);

      return () => {
        subscribersByEvent.get(changeEvent)?.delete(sync);
        if (typeof window !== 'undefined') window.removeEventListener(changeEvent, onWindowEvent);
      };
    }, [userId]);

    const seenIds = useMemo(() => new Set(ids), [ids]);

    const markOne = useCallback((id) => markSeen(userId, id), [userId]);
    const markAll = useCallback((allIds) => markManySeen(userId, allIds), [userId]);

    return { seenIds, markSeen: markOne, markAllSeen: markAll };
  }

  return { getSeenIds, markSeen, markManySeen, clearSeen, useSeenIds };
}
