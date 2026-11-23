import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Badge } from '../../components/Badge';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { Icon } from '../../components/icons';
import { normalizeStatus } from '../../services/supabaseService';
import { formatDate } from '../../utils/helpers';
import { useAnnouncementReads } from '../../utils/announcementReads';
import { useListingReads } from '../../utils/listingNotifications';
import { getListingPosition, getListingSummary, isListingFinished } from '../../utils/experience';
import { isTraineeRole } from '../../utils/roleTerms';
import './Announcements.css';

const UNREAD_TAB = 'Unread';
const GENERAL_TAB = 'General';
const EVENTS_TAB = 'Events';
const PAGE_SIZE = 6;

/**
 * Notification history.
 *
 * Three sources feed this page:
 *
 *   1. General announcements - the welcome notice and other standing news.
 *   2. Event announcements - their own tab, so an event never masquerades as
 *      general news.
 *   3. The viewer's own catalogue - OJT Postings for an intern, Programs for a
 *      trainee.  Closed listings stay here on purpose: the page is a record of
 *      what the account was told about, not a live "open now" list.
 *
 * A notification is only shown if the account was already around when it was
 * relevant.  Concretely, the sign-up date is the cut-off:
 *
 *   - a notice published after sign-up is included;
 *   - a listing that was open on the sign-up date is included, even if it has
 *     since ended;
 *   - a listing that had already ended before sign-up is excluded.
 *
 * The welcome notice is the exception: every new account should see it on its
 * first login, even if the announcement itself was published earlier.
 */
const toDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const firstValue = (...values) =>
  values.find((value) => value !== undefined && value !== null && value !== '') ?? null;

const getWindow = (listing) => ({
  start: toDate(firstValue(
    listing?.startsAt,
    listing?.starts_at,
    listing?.scheduleStart,
    listing?.schedule_start,
    listing?.startDate,
    listing?.start_date
  )),
  end: toDate(firstValue(
    listing?.endsAt,
    listing?.ends_at,
    listing?.scheduleEnd,
    listing?.schedule_end,
    listing?.endDate,
    listing?.end_date
  ))
});

const wasCaughtAtSignup = (signupAt, publishedAt, start, end) => {
  // No sign-up timestamp on file: do not hide anything on a guess.
  if (!signupAt) return true;

  // Published after the account existed - the account could have seen it.
  if (publishedAt && publishedAt >= signupAt) return true;

  // Open on the sign-up date - the account "caught" it even if it was posted
  // earlier and has since finished.
  if (start && start <= signupAt && (!end || end >= signupAt)) return true;

  // No dates at all: treat it as an open-ended notice rather than dropping it.
  if (!start && !end) return true;

  return false;
};

const normalizedCategory = (category) => String(category || '').trim().toLowerCase();

const isGeneralCategory = (category) => {
  const value = normalizedCategory(category);
  return !value || value === 'general';
};

const isEventCategory = (category) => normalizedCategory(category) === 'events';

/* The seeded welcome notice has lived under a couple of titles over time.  A
   title match is enough here because it is the only notice that must bypass
   the sign-up cutoff. */
const isWelcomeNotice = (item) => /\bwelcome\b/i.test(String(item?.title || ''));

export function StudentAnnouncements() {
  const { state } = useApp();
  const { announcements, events, opportunities, programs, currentUser, dataLoading } = state;
  const { readIds, markRead } = useAnnouncementReads(currentUser?.id);
  const { seenIds, markSeen } = useListingReads(currentUser?.id);

  const [search, setSearch] = useState('');
  const [tab, setTab] = useState(GENERAL_TAB);
  const [page, setPage] = useState(1);

  const signupAt = toDate(currentUser?.createdAt || currentUser?.created_at);
  const isTrainee = isTraineeRole(currentUser?.role);
  const listingTab = isTrainee ? 'Programs' : 'OJT Postings';
  const listingPath = isTrainee ? 'programs' : 'opportunities';
  const basePath = isTrainee ? '/trainee' : '/student';

  /* "First time" is a per-account browser flag.  The welcome notice stays in
     the General history afterwards; only its unread state is tied to the first
     login, so a returning account is not greeted as new every time. */
  const welcomeKey = currentUser?.id ? `hyt:welcome-seen:${currentUser.id}` : null;
  const isFirstTime = useMemo(() => {
    if (!welcomeKey || typeof window === 'undefined') return false;
    try {
      return !window.localStorage.getItem(welcomeKey);
    } catch (error) {
      return false;
    }
  }, [welcomeKey]);

  useEffect(() => {
    if (!welcomeKey || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(welcomeKey, '1');
    } catch (error) {
      /* A browser that blocks storage simply keeps the notice unread. */
    }
  }, [welcomeKey]);

  /* General notices.  The welcome notice bypasses the sign-up cutoff so a new
     account always receives it; every other general notice still respects the
     cutoff. */
  const generalItems = useMemo(
    () => (announcements || [])
      .filter((item) => normalizeStatus(item.status) === 'PUBLISHED')
      .filter((item) => isGeneralCategory(item.category))
      .filter((item) => {
        if (isWelcomeNotice(item)) return true;
        const publishedAt = toDate(item.publishedAt || item.published_at || item.createdAt);
        return !signupAt || !publishedAt || publishedAt >= signupAt;
      })
      .map((item) => {
        const welcome = isWelcomeNotice(item);
        return {
          id: `announcement-${item.id}`,
          sourceId: item.id,
          kind: 'announcement',
          title: item.title || 'Announcement',
          content: item.content || 'Open Announcements to read it.',
          category: GENERAL_TAB,
          date: toDate(item.publishedAt || item.published_at || item.createdAt),
          unread: welcome
            ? isFirstTime && !readIds.has(item.id)
            : !readIds.has(item.id),
          priority: item.priority || null
        };
      }),
    [announcements, signupAt, readIds, isFirstTime]
  );

  /* Event notices get their own tab, so "New event: ..." never sits under
     General again.  The same sign-up cutoff applies. */
  const eventItems = useMemo(
    () => (announcements || [])
      .filter((item) => normalizeStatus(item.status) === 'PUBLISHED')
      .filter((item) => isEventCategory(item.category))
      .filter((item) => {
        const publishedAt = toDate(item.publishedAt || item.published_at || item.createdAt);
        return !signupAt || !publishedAt || publishedAt >= signupAt;
      })
      .map((item) => ({
        id: `announcement-${item.id}`,
        sourceId: item.id,
        kind: 'announcement',
        title: item.title || 'Event',
        content: item.content || 'Open Events to read the details.',
        category: EVENTS_TAB,
        date: toDate(item.publishedAt || item.published_at || item.createdAt),
        unread: !readIds.has(item.id),
        priority: item.priority || null
      })),
    [announcements, signupAt, readIds]
  );

  /* Events that are happening right now.  An event with its own "New event:
     ..." announcement already has a row above, so only the ones without an
     announcement are added here. */
  const announcedEventTitles = useMemo(
    () => new Set(
      (announcements || [])
        .filter((item) => normalizeStatus(item.status) === 'PUBLISHED' && isEventCategory(item.category))
        .map((item) => String(item.title || '').replace(/^new event:\s*/i, '').trim().toLowerCase())
        .filter(Boolean)
    ),
    [announcements]
  );

  const ongoingEventItems = useMemo(() => {
    const now = new Date();
    return (events || [])
      .filter((item) => item && normalizeStatus(item.status) !== 'DRAFT')
      .filter((item) => {
        const title = String(item.title || '').trim().toLowerCase();
        if (announcedEventTitles.has(title)) return false;

        const { start } = getWindow(item);
        // "Ongoing" means it has started and has not finished yet.  An event
        // with no start date is treated as started so a date-less row is not
        // silently dropped.
        if (start && start > now) return false;
        return !isListingFinished(item, now, { isEvent: true });
      })
      .map((item) => {
        const { start } = getWindow(item);
        const publishedAt = toDate(
          item.createdAt || item.created_at || item.publishedAt || item.published_at
        );
        const summary = getListingSummary(item, 180);
        const schedule = typeof item.schedule === 'string' ? item.schedule : null;
        const detail = summary
          || [item.location, schedule].filter(Boolean).join(' · ')
          || 'Open Events to read the details.';

        return {
          id: `event-${item.id}`,
          sourceId: item.id,
          kind: 'event',
          title: item.title || 'Event',
          content: detail,
          category: EVENTS_TAB,
          date: start || publishedAt,
          unread: !seenIds.has(item.id),
          priority: null,
          to: `${basePath}/events`
        };
      });
  }, [events, announcedEventTitles, seenIds, basePath]);

  /* The catalogue side of the history.  Drafts are excluded because they were
     never announced; closed/completed rows are kept on purpose - the whole
     point of this page is a copy of what the account was told about. */
  const listingItems = useMemo(() => {
    const source = isTrainee ? programs : opportunities;
    return (source || [])
      .filter((item) => item && normalizeStatus(item.status) !== 'DRAFT')
      .filter((item) => {
        const publishedAt = toDate(
          item.createdAt || item.created_at || item.publishedAt || item.published_at
        );
        const { start, end } = getWindow(item);
        return wasCaughtAtSignup(signupAt, publishedAt, start, end);
      })
      .map((item) => {
        const publishedAt = toDate(
          item.createdAt || item.created_at || item.publishedAt || item.published_at
        );
        const { start } = getWindow(item);
        const position = getListingPosition(item);
        const summary = getListingSummary(item, 180);
        const detail = summary
          || [position, item.location].filter(Boolean).join(' · ')
          || 'Open the catalogue to read the details.';

        return {
          id: `listing-${item.id}`,
          sourceId: item.id,
          kind: 'listing',
          title: item.title || 'Untitled',
          content: detail,
          category: listingTab,
          date: publishedAt || start,
          unread: !seenIds.has(item.id),
          priority: null,
          to: `${basePath}/${listingPath}`
        };
      });
  }, [
    isTrainee,
    programs,
    opportunities,
    signupAt,
    seenIds,
    listingTab,
    listingPath,
    basePath
  ]);

  const allItems = useMemo(
    () => [...generalItems, ...eventItems, ...ongoingEventItems, ...listingItems].sort((left, right) => {
      const a = left.date ? left.date.getTime() : 0;
      const b = right.date ? right.date.getTime() : 0;
      return b - a;
    }),
    [generalItems, eventItems, ongoingEventItems, listingItems]
  );

  const tabs = useMemo(
    () => [UNREAD_TAB, GENERAL_TAB, EVENTS_TAB, listingTab],
    [listingTab]
  );

  const unreadCount = useMemo(
    () => allItems.filter((item) => item.unread).length,
    [allItems]
  );

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return allItems.filter((item) => {
      if (tab === UNREAD_TAB && !item.unread) return false;
      if (tab === GENERAL_TAB && item.category !== GENERAL_TAB) return false;
      if (tab === EVENTS_TAB && item.category !== EVENTS_TAB) return false;
      if (tab === listingTab && item.category !== listingTab) return false;
      if (!query) return true;
      return `${item.title} ${item.content}`.toLowerCase().includes(query);
    });
  }, [allItems, tab, search, listingTab]);

  // A new filter starts at the first page; marking one item read must not jump
  // the reader back to the top of the page they are already on.
  useEffect(() => {
    setPage(1);
  }, [tab, search]);

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pageItems = visible.slice(pageStart, pageStart + PAGE_SIZE);

  const handleMarkRead = (item) => {
    if (item.kind === 'announcement') {
      markRead(item.sourceId);
    } else {
      markSeen(item.sourceId);
    }
  };

  const emptyCopy = search.trim()
    ? {
        icon: 'search',
        title: 'No matches',
        message: 'No notification matches your search.'
      }
    : tab === UNREAD_TAB
      ? {
          icon: 'check',
          title: 'No unread notifications',
          message: 'You are all caught up.'
        }
      : tab === EVENTS_TAB
        ? {
            icon: 'calendar',
            title: 'No event notifications',
            message: 'Event notices will appear here.'
          }
        : {
            icon: 'bell',
            title: 'Nothing here yet',
            message: 'Notifications in this category will appear here.'
          };

  if (dataLoading) {
    return (
      <div className="announcements-page">
        <Skeleton width="260px" height={30} style={{ marginBottom: 16 }} />
        <Skeleton width="100%" height={42} radius={10} style={{ marginBottom: 20 }} />
        <div className="announcements-list">
          {Array.from({ length: 3 }).map((_, index) => (
            <Card key={index}>
              <Skeleton width="45%" height={18} style={{ marginBottom: 12 }} />
              <Skeleton width="95%" height={13} style={{ marginBottom: 6 }} />
              <Skeleton width="70%" height={13} style={{ marginBottom: 14 }} />
              <Skeleton width="30%" height={12} />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="announcements-page">
      <h1 className="page-title">Announcements</h1>
      <p className="page-subtitle">Your notification history</p>

      {allItems.length > 0 && (
        <div className="announcements-toolbar">
          <div className="announcements-search">
            <Icon name="search" size={16} />
            <input
              type="search"
              className="announcements-search-input"
              placeholder="Search notifications..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search notifications"
            />
          </div>
          <div className="announcements-tabs" role="tablist" aria-label="Filter notifications">
            {tabs.map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={tab === name}
                className={`announcements-tab ${tab === name ? 'active' : ''}`}
                onClick={() => setTab(name)}
              >
                {name}
                {name === UNREAD_TAB && unreadCount > 0 && (
                  <span className="announcements-tab-count">{unreadCount}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {allItems.length === 0 ? (
        <EmptyState
          icon="bell"
          title="No Notifications"
          message="Notifications you receive after signing up will appear here."
        />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={emptyCopy.icon}
          title={emptyCopy.title}
          message={emptyCopy.message}
        />
      ) : (
        <>
          <p className="announcements-result-count">
            Showing {pageStart + 1}-{Math.min(pageStart + PAGE_SIZE, visible.length)} of {visible.length}
          </p>
          <div className="announcements-list">
            {pageItems.map((item) => {
              const isUnread = item.unread;
              const badgeColor = item.kind === 'listing'
                ? 'green'
                : item.category === EVENTS_TAB
                  ? 'orange'
                  : item.priority === 'High' ? 'red' : 'blue';

              return (
                <Card
                  key={item.id}
                  className={`announcement-card ${isUnread ? 'unread' : ''}`}
                >
                  <div className="announcement-card-header">
                    <div className="announcement-card-heading">
                      {isUnread && <span className="announcement-unread-dot" aria-hidden="true" />}
                      <h3 className="announcement-card-title">{item.title}</h3>
                    </div>
                    <Badge color={badgeColor}>{item.category}</Badge>
                  </div>
                  <p className="announcement-card-content">{item.content}</p>
                  <div className={`announcement-card-date ${isUnread ? 'unread-label' : ''}`}>
                    <Icon name="calendar" size={14} />
                    <span>{formatDate(item.date) || '-'}</span>
                    {isUnread && <span>· Unread</span>}
                  </div>
                  {isUnread && (
                    <button
                      type="button"
                      className="announcement-mark-read"
                      onClick={() => handleMarkRead(item)}
                    >
                      Mark as read
                    </button>
                  )}
                </Card>
              );
            })}
          </div>

          {visible.length > PAGE_SIZE && (
            <nav className="announcements-pagination" aria-label="Notification pages">
              <button
                type="button"
                className="announcements-page-btn"
                disabled={currentPage === 1}
                onClick={() => setPage(currentPage - 1)}
              >
                Previous
              </button>
              <span className="announcements-page-info">
                Page {currentPage} of {totalPages}
              </span>
              <button
                type="button"
                className="announcements-page-btn"
                disabled={currentPage === totalPages}
                onClick={() => setPage(currentPage + 1)}
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
