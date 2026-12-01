import { fireEvent, render, screen } from '@testing-library/react';
import { StudentAnnouncements } from './Announcements';

let mockState = {};

jest.mock('../../context/AppContext', () => ({
  useApp: () => ({ state: mockState })
}));

jest.mock('../../utils/announcementReads', () => ({
  useAnnouncementReads: () => ({ readIds: new Set(), markRead: jest.fn() })
}));

jest.mock('../../utils/listingNotifications', () => ({
  useListingReads: () => ({ seenIds: new Set(), markSeen: jest.fn() })
}));

const SIGNUP = '2026-11-01T00:00:00.000Z';

/* The Events tab only lists events that are running right now, so these
   windows are expressed relative to the clock at run time.  Hard-coded dates
   silently rot: an event pinned to "November 20-30" is ongoing the day the
   test is written and finished a week later. */
const DAY_MS = 24 * 60 * 60 * 1000;
const dayOffset = (days) => new Date(Date.now() + days * DAY_MS).toISOString();

const baseState = (overrides = {}) => ({
  currentUser: { id: 'user-1', role: 'OJT/Intern', createdAt: SIGNUP },
  announcements: [],
  events: [],
  opportunities: [],
  programs: [],
  dataLoading: false,
  ...overrides
});

const general = (id, title, publishedAt) => ({
  id,
  title,
  content: `${title} content`,
  category: 'General',
  status: 'Published',
  publishedAt
});

describe('StudentAnnouncements notification history', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  test('keeps general notices in General and event notices in their own tab', () => {
    mockState = baseState({
      announcements: [
        general('a1', 'General after signup', '2026-11-02T00:00:00.000Z'),
        general('a2', 'General before signup', '2026-10-01T00:00:00.000Z'),
        {
          id: 'a3',
          title: 'New event: Pitas Calamansi',
          content: 'Event content',
          category: 'Events',
          status: 'Published',
          publishedAt: '2026-11-03T00:00:00.000Z'
        },
        {
          id: 'a4',
          title: 'New IT Internship Opportunities Available',
          content: 'Opportunity content',
          category: 'Opportunities',
          status: 'Published',
          publishedAt: '2026-11-03T00:00:00.000Z'
        }
      ]
    });

    render(<StudentAnnouncements />);

    expect(screen.getByText('General after signup')).toBeInTheDocument();
    expect(screen.queryByText('General before signup')).not.toBeInTheDocument();
    expect(screen.queryByText('New event: Pitas Calamansi')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Events' }));
    expect(screen.getByText('New event: Pitas Calamansi')).toBeInTheDocument();
    expect(screen.queryByText('New IT Internship Opportunities Available')).not.toBeInTheDocument();
  });

  test('adds ongoing events to the Events tab without duplicating announced ones', () => {
    mockState = baseState({
      events: [
        {
          id: 'e1',
          title: 'Ongoing Cleanup Drive',
          status: 'Published',
          startsAt: dayOffset(-2),
          endsAt: dayOffset(2),
          location: 'Quezon City'
        },
        {
          id: 'e2',
          title: 'Finished Event',
          status: 'Published',
          startsAt: dayOffset(-10),
          endsAt: dayOffset(-9)
        },
        {
          id: 'e3',
          title: 'Upcoming Event',
          status: 'Published',
          startsAt: dayOffset(3),
          endsAt: dayOffset(4)
        },
        {
          id: 'e4',
          title: 'Announced Ongoing',
          status: 'Published',
          startsAt: dayOffset(-2),
          endsAt: dayOffset(2)
        }
      ],
      announcements: [
        {
          id: 'a1',
          title: 'New event: Announced Ongoing',
          content: 'Announced event content',
          category: 'Events',
          status: 'Published',
          publishedAt: '2026-11-19T00:00:00.000Z'
        }
      ]
    });

    render(<StudentAnnouncements />);
    fireEvent.click(screen.getByRole('tab', { name: 'Events' }));

    expect(screen.getByText('Ongoing Cleanup Drive')).toBeInTheDocument();
    expect(screen.getByText('New event: Announced Ongoing')).toBeInTheDocument();
    expect(screen.queryByText('Finished Event')).not.toBeInTheDocument();
    expect(screen.queryByText('Upcoming Event')).not.toBeInTheDocument();
    expect(screen.queryByText('Announced Ongoing')).not.toBeInTheDocument();
  });

  test('shows the welcome notice to a new account even if it was published earlier', () => {
    mockState = baseState({
      announcements: [
        {
          id: 'welcome-1',
          title: 'Welcome to HYT Foundation Platform',
          content: 'We are excited to have you join the HYT Foundation community.',
          category: 'General',
          status: 'Published',
          publishedAt: '2026-09-16T00:00:00.000Z'
        }
      ]
    });

    render(<StudentAnnouncements />);

    expect(screen.getByText('Welcome to HYT Foundation Platform')).toBeInTheDocument();
    expect(screen.getByText('· Unread')).toBeInTheDocument();
  });

  test('keeps OJT postings that were open at sign-up even after they close', () => {
    mockState = baseState({
      opportunities: [
        {
          id: 'o1',
          title: 'Ended before signup',
          status: 'Published',
          createdAt: '2026-09-01T00:00:00.000Z',
          scheduleStart: '2026-09-01',
          scheduleEnd: '2026-09-30'
        },
        {
          id: 'o2',
          title: 'Open at signup',
          // Already closed now, but it was open on the sign-up date - history
          // must keep it.
          status: 'Closed',
          createdAt: '2026-10-01T00:00:00.000Z',
          scheduleStart: '2026-10-01',
          scheduleEnd: '2026-12-31'
        },
        {
          id: 'o3',
          title: 'Posted after signup',
          status: 'Published',
          createdAt: '2026-11-05T00:00:00.000Z',
          scheduleStart: '2026-11-05',
          scheduleEnd: '2026-11-10'
        }
      ]
    });

    render(<StudentAnnouncements />);
    fireEvent.click(screen.getByRole('tab', { name: 'OJT Postings' }));

    expect(screen.getByText('Open at signup')).toBeInTheDocument();
    expect(screen.getByText('Posted after signup')).toBeInTheDocument();
    expect(screen.queryByText('Ended before signup')).not.toBeInTheDocument();
  });

  test('paginates the full history instead of truncating it', () => {
    mockState = baseState({
      announcements: Array.from({ length: 8 }).map((_, index) =>
        general(
          `a${index + 1}`,
          `Notice ${index + 1}`,
          `2026-11-${String(index + 2).padStart(2, '0')}T00:00:00.000Z`
        )
      )
    });

    render(<StudentAnnouncements />);

    expect(screen.getByText('Showing 1-6 of 8')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('Showing 7-8 of 8')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
  });
});
