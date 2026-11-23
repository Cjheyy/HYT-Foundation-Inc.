import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Badge } from '../../components/Badge';
import { formatDate } from '../../utils/helpers';
import { isAdminRole } from '../../utils/roleTerms';
import { isEventActive, applyToOpportunity, getEventSlotState, applicationReleasesSlot, getMentorProfile } from '../../services/supabaseService';
import { DASHBOARD_DATA_CHANGED_EVENT } from '../../components/AdminDashboardMetrics';
import { showToast } from '../../utils/notifications';
import './Detail.css';

function dashboardApplicationsPath(role) {
  const normalized = String(role || '').toUpperCase().replace(/[\s-]+/g, '_');
  if (normalized === 'TRAINEE') return '/trainee/applications';
  if (normalized === 'ADMIN') return '/admin/application-review';
  return '/student/applications';
}

export function OpportunityDetail() {
  const { id } = useParams();
  const { state, dispatch, refreshData } = useApp();
  const { opportunities, applications, currentUser } = state;
  const navigate = useNavigate();
  const [applying, setApplying] = useState(false);

  /* Admins post OJT openings, they do not apply to them. The public detail
     route is not role-gated, so an admin account used to see the same
     "Apply Now" button an intern does - and the RPC accepted it. */
  const isAdmin = isAdminRole(currentUser?.role);

  const opportunity = opportunities.find((o) => o.id === id);
  const slotState = useMemo(() => getEventSlotState(opportunity || {}), [opportunity]);
  const myApplication = useMemo(
    () => (applications || []).find((app) => app.opportunityId === id && app.userId === currentUser?.id),
    [applications, id, currentUser]
  );

  // One OJT posting application per intern. Mirrors applyToEvent()'s server-side
  // guard so the button is disabled instead of failing after the click.
  const blockingApplication = useMemo(() => (applications || []).find((app) => {
    if (app.userId !== currentUser?.id) return false;
    const oppId = app.opportunityId || app.opportunity_id;
    if (!oppId || oppId === id) return false;
    return !applicationReleasesSlot(app.status);
  }), [applications, currentUser, id]);

  /**
   * The mentor assigned to this posting.
   *
   * Read off the posting row, never chosen by the applicant - the assignment
   * belongs to the posting and the student has no say in it. The card is filled
   * from a narrow SECURITY DEFINER function because an applicant cannot read
   * another person's `users` row; when that function is missing the card falls
   * back to the plain "no mentor assigned" state rather than inventing a name.
   */
  const assignedMentorId = opportunity?.mentorId || opportunity?.mentor_id || '';
  const [mentor, setMentor] = useState(null);
  const [mentorLoading, setMentorLoading] = useState(Boolean(assignedMentorId));

  useEffect(() => {
    let active = true;
    if (!assignedMentorId) {
      setMentor(null);
      setMentorLoading(false);
      return () => { active = false; };
    }
    setMentorLoading(true);
    getMentorProfile(assignedMentorId).then((profile) => {
      if (!active) return;
      setMentor(profile);
      setMentorLoading(false);
    });
    return () => { active = false; };
  }, [assignedMentorId]);

  if (!opportunity || !isEventActive(opportunity)) {
    return (
      <div className="detail-page">
        <div className="container">
          <div className="not-found">
            <h2>Opportunity Not Found</h2>
            <Button onClick={() => navigate('/opportunities')}>Back to Opportunities</Button>
          </div>
        </div>
      </div>
    );
  }

  // Only render a section when it actually carries content.  Empty arrays used
  // to leave bare "Objectives" / "Requirements" / "HYT Thrusts" headings
  // floating above nothing.
  const objectives = (Array.isArray(opportunity.objectives) ? opportunity.objectives : []).filter(Boolean);
  const requirements = (Array.isArray(opportunity.requirements) ? opportunity.requirements : []).filter(Boolean);
  const thrustTags = (Array.isArray(opportunity.thrusts) ? opportunity.thrusts : []).filter(Boolean);
  const description = String(opportunity.description || '').trim();

  const handleApply = async () => {
    if (!currentUser) {
      navigate('/login', { state: { from: `/opportunities/${id}` } });
      return;
    }
    // Belt and braces: the button is already disabled for an admin, but the
    // handler refuses too so no future call site can route around it.
    if (isAdmin) return;
    if (myApplication) {
      navigate(dashboardApplicationsPath(currentUser.role));
      return;
    }
    if (blockingApplication) {
      showToast('You already have an OJT application. Only one OJT posting application is allowed per intern.', 'error');
      return;
    }
    if (slotState.isFull) return;
    setApplying(true);
    try {
      const created = await applyToOpportunity(id, currentUser.id);
      dispatch({ type: 'ADD_APPLICATION', payload: created });
      dispatch({
        type: 'UPDATE_OPPORTUNITY',
        payload: { id, availableSlots: Math.max(0, slotState.available - 1), totalSlots: slotState.total }
      });
      showToast('Application submitted. It is now visible under Application Review.', 'success');
      await refreshData().catch(() => undefined);
      window.dispatchEvent(new Event(DASHBOARD_DATA_CHANGED_EVENT));
      navigate(dashboardApplicationsPath(currentUser.role));
    } catch (error) {
      console.error('Apply to opportunity failed:', error);
      showToast(error.message || 'Failed to submit application.', 'error');
      await refreshData().catch(() => undefined);
    } finally {
      setApplying(false);
    }
  };

  const applyLabel = !currentUser
    ? 'Login to Apply'
    : isAdmin
      ? 'Admins cannot apply'
      : myApplication
        ? 'View My Application'
        : blockingApplication
          ? 'One OJT Application Only'
          : slotState.isFull
            ? 'No Slots Available'
            : applying ? 'Submitting...' : 'Apply Now';

  return (
    <div className="detail-page">
      <div className="container">
        <Button variant="ghost" onClick={() => navigate('/opportunities')}>
          Back to OJT Postings
        </Button>

        <div className="detail-grid">
          <div className="detail-main">
            <div className="detail-header">
              <div className="detail-badges">
                <Badge color="blue">{opportunity.category}</Badge>
                <Badge status={opportunity.status}>{opportunity.status}</Badge>
              </div>
              <h1 className="detail-title">{opportunity.title}</h1>
              <p className="detail-org">{opportunity.organization}</p>
            </div>

            {/* Who will actually supervise this placement. The mentor is set on
                the posting by HYT Foundation, so this is the real assignment
                rather than a suggestion. Rendered as its own card so an
                applicant can find it without reading the whole sidebar. */}
            <Card className="mentor-card">
              <h2 className="section-title">Your Mentor</h2>

              {mentorLoading ? (
                <p className="mentor-empty">Loading mentor details...</p>
              ) : mentor ? (
                <div className="mentor-card-body">
                  <div className="mentor-avatar" aria-hidden="true">
                    {mentor.profilePicture ? (
                      <img src={mentor.profilePicture} alt="" loading="lazy" />
                    ) : (
                      <span>{mentor.fullName.trim().charAt(0).toUpperCase()}</span>
                    )}
                  </div>

                  <div className="mentor-card-text">
                    <p className="mentor-name">{mentor.fullName}</p>
                    <p className="mentor-role-line">
                      {[mentor.specialization, mentor.department].filter(Boolean).join(' · ')
                        || 'Mentor, HYT Foundation'}
                    </p>

                    {mentor.department && (
                      <p className="mentor-meta">
                        <span className="mentor-meta-label">Department</span>
                        <span>{mentor.department}</span>
                      </p>
                    )}

                    {mentor.expertise.length > 0 && (
                      <div className="mentor-expertise">
                        {mentor.expertise.slice(0, 4).map((tag) => (
                          <Badge key={tag} color="blue">{tag}</Badge>
                        ))}
                      </div>
                    )}

                    <p className="mentor-note">
                      This posting places you under {mentor.fullName}. The mentor is
                      set by HYT Foundation and cannot be changed from this form.
                    </p>
                  </div>
                </div>
              ) : (
                <p className="mentor-empty">
                  No mentor has been assigned to this posting yet. HYT Foundation
                  assigns one before you start, so this will be updated.
                </p>
              )}
            </Card>

            <Card>
              <h2 className="section-title">About This Opportunity</h2>
              <p className="detail-description">
                {description || 'No description has been provided for this posting yet.'}
              </p>

              {objectives.length > 0 && (
                <>
                  <h3 className="subsection-title">Objectives</h3>
                  <ul className="detail-list">
                    {objectives.map((obj, idx) => (
                      <li key={idx}>{obj}</li>
                    ))}
                  </ul>
                </>
              )}

              {requirements.length > 0 && (
                <>
                  <h3 className="subsection-title">Requirements</h3>
                  <ul className="detail-list">
                    {requirements.map((req, idx) => (
                      <li key={idx}>{req}</li>
                    ))}
                  </ul>
                </>
              )}

              {thrustTags.length > 0 && (
                <>
                  <h3 className="subsection-title">HYT Thrusts</h3>
                  <div className="detail-thrusts">
                    {thrustTags.map((thrust, idx) => (
                      <Badge key={idx} color="blue">{thrust}</Badge>
                    ))}
                  </div>
                </>
              )}
            </Card>
          </div>

          <div className="detail-sidebar">
            <Card>
              <h3 className="sidebar-title">Details</h3>
              <div className="detail-info">
                <div className="info-item">
                  <span className="info-label">Category</span>
                  <span className="info-value">{opportunity.category}</span>
                </div>
                <div className="info-item">
                  <span className="info-label">Location</span>
                  <span className="info-value">{opportunity.location}</span>
                </div>
                <div className="info-item">
                  <span className="info-label">Setup</span>
                  <span className="info-value">{opportunity.setup}</span>
                </div>
                <div className="info-item">
                  <span className="info-label">Required Hours</span>
                  <span className="info-value">{opportunity.requiredHours} hours</span>
                </div>
                <div className="info-item">
                  <span className="info-label">Schedule</span>
                  <span className="info-value">{opportunity.schedule}</span>
                </div>
                <div className="info-item">
                  <span className="info-label">Available Slots</span>
                  <span className="info-value">{slotState.available} of {slotState.total} remaining</span>
                </div>
                <div className="info-item">
                  <span className="info-label">Application Deadline</span>
                  <span className="info-value">{formatDate(opportunity.applicationDeadline)}</span>
                </div>
              </div>

              <Button
                onClick={handleApply}
                disabled={applying || isAdmin || (Boolean(currentUser) && !myApplication && (slotState.isFull || Boolean(blockingApplication)))}
                style={{ width: '100%', marginTop: '20px' }}
              >
                {applyLabel}
              </Button>
              {isAdmin && (
                <p className="text-small text-muted" style={{ marginTop: '8px', textAlign: 'center' }}>
                  Admin accounts manage OJT postings from the dashboard instead of applying to them.
                </p>
              )}
              {!isAdmin && blockingApplication && !myApplication && (
                <p className="text-small text-muted" style={{ marginTop: '8px', textAlign: 'center' }}>
                  You already have an active OJT application. Only one OJT posting application is allowed per intern.
                </p>
              )}
              {!isAdmin && slotState.isFull && !myApplication && !blockingApplication && (
                <p className="text-small text-muted" style={{ marginTop: '8px', textAlign: 'center' }}>
                  This opportunity has reached full capacity.
                </p>
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
