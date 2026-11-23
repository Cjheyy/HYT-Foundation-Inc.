import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { Icon } from './icons';
import { useAnnouncementReads } from '../utils/announcementReads';
import { buildAttentionItems, getPublishedAnnouncements } from '../utils/attention';
import { buildListingNotifications, useListingReads } from '../utils/listingNotifications';
import { isTraineeRole } from '../utils/roleTerms';
import './AttentionCenter.css';

const pluralize = (count, singular, plural = `${singular}s`) =>
  `${count} ${count === 1 ? singular : plural}`;

/**
 * How many general notices the panel shows.
 *
 * The general area is for the foundation's standing notices only. The one
 * catalogue section this role can act on - OJT Postings for an intern,
 * Programs for a trainee - sits below it.
 */
const ANNOUNCEMENT_LIMIT = 2;

/**
 * The one catalogue section this role needs. Events are deliberately absent:
 * the notification history is about things the account can act on, and an
 * event announcement was the noisiest row in the old panel.
 */
const getListingSections = (role) => (
  isTraineeRole(role)
    ? [{ kind: 'program', title: 'Programs', icon: 'book' }]
    : [{ kind: 'opportunity', title: 'OJT Postings', icon: 'target' }]
);

const toDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * Bell + count in the portal header, opening a panel of everything that is
 * waiting on the signed-in user.
 *
 * The panel is deliberately split into categories rather than one stream:
 *
 *   Announcements   the foundation's standing general notices (max two)
 *   OJT Postings    only for OJT/Intern accounts
 *   Programs        only for Trainee accounts
 *   Needs attention requirements, returned reports, pending clock-outs
 *
 * Role targeting comes from buildListingNotifications, which mirrors the nav
 * and the pages' own filters, so a section never links somewhere that would
 * hide the thing it announced.
 *
 * Read state is cached in localStorage and mirrored to
 * public.notification_reads, so "Mark all read" survives a refresh and follows
 * the account to another device.
 */
export function AttentionCenter({ basePath = '/student' }) {
  const { state } = useApp();
  const { currentUser } = state;
  const { readIds, markAllRead } = useAnnouncementReads(currentUser?.id);
  const { seenIds, markAllSeen } = useListingReads(currentUser?.id);
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef(null);

  const signupAt = toDate(currentUser?.createdAt || currentUser?.created_at);
  const listingSectionsForRole = useMemo(
    () => getListingSections(currentUser?.role),
    [currentUser?.role]
  );

  const listingItems = useMemo(
    () => buildListingNotifications({
      state,
      role: currentUser?.role,
      userId: currentUser?.id,
      basePath,
      seenIds
    }),
    [state, currentUser?.role, currentUser?.id, basePath, seenIds]
  );

  const actionableItems = useMemo(
    () => buildAttentionItems({ state, userId: currentUser?.id, basePath, readIds })
      // Announcements have their own section now; the aggregate "N unread
      // announcements" row would be the same news twice.
      .filter((item) => item.id !== 'announcements'),
    [state, currentUser?.id, basePath, readIds]
  );

  /* The general area: standing notices and event notices, newest first.
     Opportunity announcements are replaced by the OJT Postings section. */
  const announcementItems = useMemo(
    () => getPublishedAnnouncements(state)
      .filter((announcement) => {
        const category = String(announcement.category || '').trim().toLowerCase();
        return !category || category === 'general' || category === 'events';
      })
      .filter((announcement) => {
        const publishedAt = toDate(
          announcement.publishedAt || announcement.published_at || announcement.createdAt
        );
        return !signupAt || !publishedAt || publishedAt >= signupAt;
      })
      .slice(0, ANNOUNCEMENT_LIMIT)
      .map((announcement) => ({
        id: `announcement-${announcement.id}`,
        announcementId: announcement.id,
        unread: !readIds.has(announcement.id),
        title: announcement.title || 'Announcement',
        detail: announcement.content
          ? String(announcement.content).replace(/\s+/g, ' ').trim().slice(0, 90)
          : 'Open Announcements to read it',
        to: `${basePath}/announcements`
      })),
    [state, readIds, basePath, signupAt]
  );

  const visibleListingItems = useMemo(
    () => listingItems.filter((item) => listingSectionsForRole.some((section) => section.kind === item.kind)),
    [listingItems, listingSectionsForRole]
  );

  const listingSections = useMemo(
    () => listingSectionsForRole
      .map((section) => ({
        ...section,
        items: visibleListingItems.filter((item) => item.kind === section.kind)
      }))
      .filter((section) => section.items.length > 0),
    [visibleListingItems, listingSectionsForRole]
  );

  const unreadAnnouncements = announcementItems.filter((item) => item.unread).length;
  const count = unreadAnnouncements + visibleListingItems.length + actionableItems.length;

  const publishedIds = useMemo(
    () => getPublishedAnnouncements(state).map((announcement) => announcement.id),
    [state]
  );
  const listingIds = useMemo(
    () => visibleListingItems.map((item) => item.listingId),
    [visibleListingItems]
  );
  const hasUnread = unreadAnnouncements > 0 || listingIds.length > 0;

  /**
   * Mark every category read in one go.
   *
   * All published announcement ids are stored, not just the two on screen, so
   * an older notice cannot reappear as unread the moment the panel re-sorts.
   * New items arriving afterwards are untouched and stay unread.
   */
  const handleMarkAllRead = () => {
    markAllRead(publishedIds);
    if (listingIds.length) markAllSeen(listingIds);
  };

  // Dismiss on outside click or Escape.
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const label = count
    ? `Needs attention: ${pluralize(count, 'item')}`
    : 'Nothing needs your attention';

  const renderItem = (item, { tone = 'info', icon = 'bell', unread = false } = {}) => (
    <li key={item.id}>
      <Link
        to={item.to}
        className={`attention-item tone-${item.tone || tone}${unread ? ' is-unread' : ''}`}
        onClick={() => setOpen(false)}
      >
        <span className="attention-item-icon"><Icon name={item.icon || icon} size={16} /></span>
        <span className="attention-item-body">
          <span className="attention-item-title">{item.title}</span>
          <span className="attention-item-detail">{item.detail}</span>
        </span>
      </Link>
    </li>
  );

  return (
    <div className="attention-center" ref={wrapperRef}>
      <button
        type="button"
        className={`attention-bell ${open ? 'open' : ''} ${count ? 'has-items' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={label}
      >
        <Icon name="bell" size={18} />
        {count > 0 && <span className="attention-count">{count > 9 ? '9+' : count}</span>}
      </button>

      {open && (
        <div className="attention-panel" role="dialog" aria-label="Notifications">
          <div className="attention-panel-head">
            <span>Notifications</span>
            {hasUnread && (
              <button
                type="button"
                className="attention-mark-all"
                onClick={handleMarkAllRead}
              >
                Mark all read
              </button>
            )}
          </div>

          {count === 0 && listingSections.length === 0 && announcementItems.length === 0 ? (
            <div className="attention-empty">
              <Icon name="check" size={20} color="#10B981" />
              <span>You&apos;re all caught up.</span>
            </div>
          ) : (
            <div className="attention-sections">
              {announcementItems.length > 0 && (
                <section className="attention-section">
                  <h3 className="attention-section-title">
                    <Icon name="bell" size={14} />
                    <span>Announcements</span>
                  </h3>
                  <ul className="attention-list">
                    {announcementItems.map((item) => renderItem(item, { unread: item.unread }))}
                  </ul>
                </section>
              )}

              {listingSections.map((section) => (
                <section className="attention-section" key={section.kind}>
                  <h3 className="attention-section-title">
                    <Icon name={section.icon} size={14} />
                    <span>{section.title}</span>
                  </h3>
                  <ul className="attention-list">
                    {section.items.map((item) => renderItem(item))}
                  </ul>
                </section>
              ))}

              {actionableItems.length > 0 && (
                <section className="attention-section">
                  <h3 className="attention-section-title">
                    <Icon name="alert" size={14} />
                    <span>Needs your attention</span>
                  </h3>
                  <ul className="attention-list">
                    {actionableItems.map((item) => renderItem(item))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
