import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { ModuleCard, ModuleGrid } from '../../components/ModuleCard';
import { Icon } from '../../components/icons';
import { getApplicationsByStudent } from '../../services/applicationService';
import { getOJTByStudent } from '../../services/ojtService';
import { getEventSlotState, isEventActive } from '../../services/supabaseService';
import { formatEventWindow } from './Events';
import {
  formatDate,
  formatScheduleRange,
  getFirstName,
  toLocalISODate
} from '../../utils/helpers';
import { getRoleTerms } from '../../utils/roleTerms';
import {
  deriveExperienceEntries,
  computeExperienceSchedule,
  findApplicationListing,
  formatListingSchedule,
  getApplicationListingTitle,
  getApplicationListingTypeLabel,
  isApplicationInPlay
} from '../../utils/experience';
import './Dashboard.css';

/**
 * Hours to two decimals, so Rendered / Remaining / Required line up as a
 * column.  Guarded rather than trusting the value: `toFixed` on a non-finite
 * number renders "NaN.00" straight into the card.
 */
const formatHours = (value) => {
  const hours = Number(value);
  return Number.isFinite(hours) ? hours.toFixed(2) : '0.00';
};

export function StudentDashboard() {
  const { state } = useApp();
  const { currentUser, applications, ojtRecords, announcements, requirements, programs, opportunities, events } = state;
  const navigate = useNavigate();

  // "OJT / Experience" for an OJT/Intern, plain "Experience" for a Trainee.
  const terms = getRoleTerms(currentUser?.role);

  /**
   * Dream Academy programmes are Trainee-only.
   *
   * An OJT/Intern is placed at a company, so a programme is never theirs to
   * see - but `state.programs` is loaded for every signed-in account and the
   * shared helpers happily resolved a leftover `program_id` row. The result
   * was a programme title showing up as "Active Application" and again inside
   * the OJT / Experience card on the OJT dashboard. Scoping both the rows and
   * the listings to the role removes the leak at the source, so every card on
   * this page agrees about which catalogue it is reading.
   */
  const myApplications = useMemo(() => {
    const mine = getApplicationsByStudent(applications, currentUser?.id);
    if (terms.isTrainee) return mine;
    return mine.filter((app) => !(app.programId || app.program_id));
  }, [applications, currentUser?.id, terms.isTrainee]);

  /** The catalogue this portal is allowed to read, in one object. */
  const roleListings = useMemo(
    () => ({
      opportunities,
      events,
      programs: terms.isTrainee ? programs : []
    }),
    [opportunities, events, programs, terms.isTrainee]
  );

  /**
   * Every application still in play - pending AND approved-but-unfinished.
   * `activeApplication` (singular) is kept for the journey stages below.
   *
   * Date-aware: an approved application whose event or placement has already
   * ended is Done, not active, so it must not sit on this card beside the Done
   * tile on My Applications.
   */
  const activeApplications = useMemo(
    () => myApplications.filter((app) => isApplicationInPlay(app, {
      listing: findApplicationListing(app, roleListings)
    })),
    [myApplications, roleListings]
  );
  const activeApplication = activeApplications[0];

  /** Which application the "more info" dialog is showing. */
  const [selectedApplication, setSelectedApplication] = useState(null);

  const listingTitle = (app) => getApplicationListingTitle(app, roleListings);

  const myOJT = getOJTByStudent(ojtRecords, currentUser?.id);
  const myRequirements = requirements.filter(req => req.studentId === currentUser?.id);
  const pendingRequirements = myRequirements.filter(req => 
    ['Required', 'Rejected'].includes(req.status)
  );

  /**
   * Approved applications become experiences.  A pending one must never appear
   * here - it stays in My Applications until an administrator approves it.
   */
  const experiences = useMemo(() => {
    const requiredHours = Number(currentUser?.requiredHours || myOJT?.requiredHours || 0);
    const renderedHours = Number(currentUser?.renderedHours || myOJT?.verifiedHours || 0);

    // The hours go in so the Done/Ongoing split uses the same rule as My
    // Applications. Deriving them here instead would let the two screens
    // disagree about whether an experience has finished.
    const entries = deriveExperienceEntries({
      applications: myApplications,
      ...roleListings,
      currentUser,
      requiredHours,
      renderedHours
    });

    return entries.map((entry) => ({
      ...entry,
      schedule: computeExperienceSchedule({
        startDate: myOJT?.startDate || entry.approvedAt,
        requiredHours,
        renderedHours,
        completedAt: myOJT?.completionDate || entry.completedAt
      })
    }));
  }, [myApplications, roleListings, currentUser, myOJT]);

  /** Rendered-vs-required hours, shared by the experience card and its bar. */
  const progress = useMemo(() => {
    const required = Number(currentUser?.requiredHours || myOJT?.requiredHours || 0);
    const rendered = Number(currentUser?.renderedHours || myOJT?.verifiedHours || 0);
    const remaining = Math.max(0, Math.round((required - rendered) * 100) / 100);
    const percent = required > 0 ? Math.min(100, (rendered / required) * 100) : 0;
    return { required, rendered, remaining, percent };
  }, [currentUser, myOJT]);

  /**
   * The published events this portal can still join.  RLS already restricts a
   * non-admin session to PUBLISHED rows, but the status test is repeated here
   * so the dashboard, the Events page and the landing page cannot disagree
   * about what "available" means.
   */
  const availableEvents = useMemo(
    () => (events || []).filter(
      (item) => String(item.status).toLowerCase() === 'published' && isEventActive(item)
    ),
    [events]
  );

  /**
   * Open OJT postings, tested the same way the Opportunities page tests them
   * (`published` AND still inside its window).  Counting on status alone would
   * promise postings the page then hides.
   */
  const openPostings = useMemo(
    () => (opportunities || []).filter(
      (item) => String(item.status).toLowerCase() === 'published' && isEventActive(item)
    ).length,
    [opportunities]
  );

  const journeyStages = [
    { name: 'Discover', active: true, completed: true },
    { name: 'Apply', active: !!activeApplication, completed: !!activeApplication },
    { name: 'Prepare', active: activeApplication?.status === 'Accepted', completed: activeApplication?.status === 'Accepted' || activeApplication?.status === 'Ongoing' },
    { name: 'Experience', active: activeApplication?.status === 'Ongoing', completed: activeApplication?.status === 'Ongoing' },
    { name: 'Complete', active: myOJT?.status === 'Completed', completed: myOJT?.status === 'Completed' }
  ];

  const recentAnnouncements = announcements.slice(0, 3);

  return (
    <div className="student-dashboard">
      <div className="dashboard-header">
        <div>
          <h1 className="dashboard-title">Welcome back, {getFirstName(currentUser)}!</h1>
          <p className="dashboard-subtitle">Track your progress and manage your opportunities</p>
        </div>
      </div>

      <div className="dashboard-grid">
        {/* Active Application */}
        <Card className="dashboard-card">
          <div className="card-header">
            <h3 className="card-title">Active Application</h3>
            {activeApplications.length > 0 && (
              <span className="active-app-count">{activeApplications.length}</span>
            )}
          </div>
          {activeApplications.length > 0 ? (
            <div className="card-content">
              <ul className="active-app-list">
                {activeApplications.map((app) => (
                  <li key={app.id}>
                    <button
                      type="button"
                      className="active-app-row"
                      onClick={() => setSelectedApplication(app)}
                      aria-label={`More info about ${listingTitle(app)}`}
                    >
                      <span className="active-app-main">
                        <span className="active-app-title">{listingTitle(app)}</span>
                        <span className="active-app-date">
                          Applied on {formatDate(app.appliedAt || app.createdAt) || '--'}
                        </span>
                      </span>
                      <Badge status={app.status}>{app.status}</Badge>
                    </button>
                  </li>
                ))}
              </ul>
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate('/student/applications')}
                style={{ marginTop: '12px', width: '100%' }}
              >
                View my applications
              </Button>
            </div>
          ) : (
            <div className="empty-card-content">
              <p className="empty-text">No active applications</p>
              <Button size="sm" onClick={() => navigate('/student/opportunities')}>
                Browse Opportunities
              </Button>
            </div>
          )}
        </Card>

        {/* Events - the published events this portal can still join. Reuses the
            Active Application card's list markup so no new design is added. */}
        <Card className="dashboard-card">
          <div className="card-header">
            <h3 className="card-title">{terms.eventsLabel}</h3>
            {availableEvents.length > 0 && (
              <span className="active-app-count">{availableEvents.length}</span>
            )}
          </div>
          <div className="card-content">
            {availableEvents.length > 0 ? (
              <>
                <ul className="active-app-list">
                  {availableEvents.map((event) => {
                    const slots = getEventSlotState(event);
                    return (
                      <li key={event.id}>
                        <button
                          type="button"
                          className="active-app-row"
                          onClick={() => navigate('/student/events')}
                          aria-label={`More info about ${event.title}`}
                        >
                          <span className="active-app-main">
                            <span className="active-app-title">{event.title}</span>
                            <span className="active-app-date">{formatEventWindow(event)}</span>
                          </span>
                          <Badge color={slots.isFull ? 'red' : 'green'}>
                            {slots.isFull ? 'Full' : `${slots.available} slots`}
                          </Badge>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => navigate('/student/events')}
                  style={{ marginTop: '12px', width: '100%' }}
                >
                  Browse {terms.eventsLabel}
                </Button>
              </>
            ) : (
              <div className="empty-card-content">
                <p className="empty-text">No events posted yet</p>
                <p className="empty-hint">
                  Only published events appear here - a draft stays hidden until an
                  administrator publishes it
                </p>
                <Button size="sm" onClick={() => navigate('/student/events')}>
                  Browse {terms.eventsLabel}
                </Button>
              </div>
            )}
          </div>
        </Card>

        {/* Experience - every approved application lands here */}
        <Card className="dashboard-card experience-card">
          <div className="card-header">
            <h3 className="card-title">{terms.experienceLabel}</h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate('/student/applications')}
            >
              View my applications
            </Button>
          </div>

          {experiences.length > 0 ? (
            <div className="card-content">
              <ul className="experience-list">
                {experiences.map((entry) => (
                  <li key={entry.id} className="experience-item">
                    <div className="experience-item-head">
                      <h4 className="experience-item-title">{entry.title}</h4>
                      <Badge
                        status={entry.isComplete ? 'Completed' : 'Ongoing'}
                        color={entry.isComplete ? 'green' : 'teal'}
                      >
                        {entry.state}
                      </Badge>
                    </div>
                    <div className="experience-item-meta">
                      <span className="experience-item-org">{entry.organization}</span>
                      <span className="experience-item-dates">
                        {entry.type === 'event'
                          ? formatListingSchedule(entry.listing, { isEvent: true }) || '--'
                          : formatScheduleRange(
                              toLocalISODate(entry.schedule.startDate),
                              toLocalISODate(entry.schedule.endDate)
                            ) || '--'}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
              {/* Only true for the engagements whose end is projected. An event
                  prints its own diary date, so the note would be a lie. */}
              {experiences.some((entry) => entry.type !== 'event') && (
                <p className="experience-note">
                  End dates are projected from the hours still to be rendered.
                </p>
              )}

              {progress.required > 0 && (
                <>
                  <div className="experience-stats">
                    <div className="experience-tile is-rendered">
                      <div className="experience-tile-label">Rendered</div>
                      <div className="experience-tile-value">
                        {formatHours(progress.rendered)}
                        <span className="unit">h</span>
                      </div>
                    </div>
                    <div className="experience-tile is-remaining">
                      <div className="experience-tile-label">Remaining</div>
                      <div className="experience-tile-value">
                        {formatHours(progress.remaining)}
                        <span className="unit">h</span>
                      </div>
                    </div>
                  </div>

                  <div className="experience-progress">
                    <div className="experience-progress-main">
                      <div className="experience-progress-label">
                        Progress · {formatHours(progress.required)} h required
                      </div>
                      <div className="progress-bar">
                        <div
                          className="progress-bar-fill"
                          style={{
                            width: `${progress.percent}%`,
                            // Only reserve a sliver once there is something to
                            // show. A blanket min-width painted an 8px bar at
                            // 0%, which reads as progress that was never made.
                            minWidth: progress.percent > 0 ? 6 : 0
                          }}
                        />
                      </div>
                    </div>
                    <span className="experience-progress-value">
                      {progress.percent.toFixed(1)}%
                    </span>
                  </div>
                </>
              )}

              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate('/student/ojt')}
                style={{ marginTop: '16px', width: '100%' }}
              >
                View {terms.experienceLabel} Details
              </Button>
            </div>
          ) : (
            <div className="empty-card-content">
              <p className="empty-text">
                No approved {terms.isTrainee ? 'program' : 'posting'} yet
              </p>
              <p className="empty-hint">
                An application moves here once an administrator approves it
              </p>
              <Button size="sm" onClick={() => navigate('/student/applications')}>
                View my applications
              </Button>
            </div>
          )}
        </Card>

        {/* Requirements */}
        <Card className="dashboard-card">
          <div className="card-header">
            <h3 className="card-title">Requirements</h3>
          </div>
          <div className="card-content">
            {pendingRequirements.length > 0 ? (
              <>
                <div className="requirement-alert">
                  <span className="alert-icon"><Icon name="alert" size={16} /></span>
                  <span>{pendingRequirements.length} requirement(s) need attention</span>
                </div>
                <Button 
                  size="sm" 
                  onClick={() => navigate('/student/requirements')}
                  style={{ marginTop: '12px', width: '100%' }}
                >
                  View Requirements
                </Button>
              </>
            ) : myRequirements.length > 0 ? (
              <>
                <div className="requirement-success">
                  <span className="success-icon">✓</span>
                  <span>All requirements submitted</span>
                </div>
                <Button 
                  size="sm" 
                  variant="outline"
                  onClick={() => navigate('/student/requirements')}
                  style={{ marginTop: '12px', width: '100%' }}
                >
                  View Requirements
                </Button>
              </>
            ) : (
              <div className="empty-card-content">
                <p className="empty-text">No requirements yet</p>
              </div>
            )}
          </div>
        </Card>

        {/* Quick Actions - the same four destinations, rendered as module
            tiles. Each tile is a real link, so the whole box is the target and
            the count sits inside it rather than in a second control. */}
        <Card className="dashboard-card quick-actions-card">
          <div className="card-header">
            <h3 className="card-title">Quick Actions</h3>
          </div>
          <ModuleGrid label="Quick actions">
            <ModuleCard
              to="/student/opportunities"
              icon="target"
              label="Browse Opportunities"
              hint={openPostings > 0
                ? `${openPostings} open posting${openPostings === 1 ? '' : 's'}`
                : 'No open postings right now'}
            />
            <ModuleCard
              to="/student/applications"
              icon="file"
              label="My Applications"
              count={myApplications.length}
              hint={activeApplications.length > 0
                ? `${activeApplications.length} still in play`
                : 'Nothing in progress'}
            />
            {myOJT && (
              <ModuleCard
                to="/student/daily-reports"
                icon="clock"
                label="Submit Daily Report"
                hint="Log the hours you worked"
              />
            )}
            <ModuleCard
              to="/student/certificates"
              icon="award"
              label="View Certificates"
              hint="Your issued records"
            />
          </ModuleGrid>
        </Card>
      </div>

      {/* Journey Progress */}
      <Card className="journey-card">
        <div className="card-header">
          <h3 className="card-title">Your Journey</h3>
        </div>
        <div className="journey-stages">
          {journeyStages.map((stage, index) => (
            <div key={index} className={`journey-stage ${stage.active ? 'active' : ''} ${stage.completed ? 'completed' : ''}`}>
              <div className="stage-indicator">
                {stage.completed ? '✓' : index + 1}
              </div>
              <div className="stage-name">{stage.name}</div>
            </div>
          ))}
        </div>
      </Card>

      {/* Announcements */}
      {recentAnnouncements.length > 0 && (
        <Card>
          <div className="card-header">
            <h3 className="card-title">Recent Announcements</h3>
            <Button 
              variant="ghost" 
              size="sm"
              onClick={() => navigate('/student/announcements')}
            >
              View All
            </Button>
          </div>
          <div className="announcements-list">
            {recentAnnouncements.map((announcement) => (
              <div 
                key={announcement.id} 
                className="announcement-item"
                onClick={() => navigate('/student/announcements')}
              >
                <div className="announcement-icon"><Icon name="bell" size={18} /></div>
                <div className="announcement-content">
                  <h4 className="announcement-title">{announcement.title}</h4>
                  <p className="announcement-preview">
                    {announcement.content.substring(0, 100)}...
                  </p>
                  <span className="announcement-date">{formatDate(announcement.publishedAt)}</span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* "More info" for one active application. */}
      <Modal
        isOpen={!!selectedApplication}
        onClose={() => setSelectedApplication(null)}
        title={selectedApplication ? listingTitle(selectedApplication) : ''}
        footer={
          <Button size="sm" onClick={() => setSelectedApplication(null)}>
            Close
          </Button>
        }
      >
        {selectedApplication && (
          <div className="application-detail">
            <div className="application-detail-row">
              <span className="application-detail-label">Status</span>
              <span className="application-detail-value">
                <Badge status={selectedApplication.status}>{selectedApplication.status}</Badge>
              </span>
            </div>
            <div className="application-detail-row">
              <span className="application-detail-label">Type</span>
              <span className="application-detail-value">
                {getApplicationListingTypeLabel(selectedApplication)}
              </span>
            </div>
            <div className="application-detail-row">
              <span className="application-detail-label">Applied on</span>
              <span className="application-detail-value">
                {formatDate(selectedApplication.appliedAt || selectedApplication.createdAt) || '--'}
              </span>
            </div>
            <div className="application-detail-row">
              <span className="application-detail-label">Reviewed on</span>
              <span className="application-detail-value">
                {selectedApplication.reviewedAt
                  ? formatDate(selectedApplication.reviewedAt)
                  : 'Not yet reviewed'}
              </span>
            </div>
            <div className="application-detail-row">
              <span className="application-detail-label">Notes</span>
              <span className="application-detail-value">
                {selectedApplication.notes || selectedApplication.adminNote || '--'}
              </span>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
