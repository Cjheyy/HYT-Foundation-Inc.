import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { Input } from '../../components/Input';
import { Textarea } from '../../components/Textarea';
import { Select } from '../../components/Select';
import { DateField } from '../../components/DateField';
import { Icon } from '../../components/icons';
import { createOpportunity, cleanupExpiredEvents, isEventActive, getEventSlotState, updateOpportunity, backfillApplicationMentors } from '../../services/supabaseService';
import { PROGRAM_SLOT_OPTIONS, formatScheduleRange } from '../../utils/helpers';
import { isMentorRole, describeMentorOption } from '../../utils/roleTerms';
import { todayIso } from '../../utils/dateParts';
import { PARTNER_ORGANIZATIONS } from '../../data/partnerOrganizations';
import { showToast } from '../../utils/notifications';
import { DASHBOARD_DATA_CHANGED_EVENT } from '../../components/AdminDashboardMetrics';
import './Admin.css';

const emptyForm = {
  title: '',
  position: '',
  organization: '',
  description: '',
  location: '',
  setup: 'On-site',
  duration: '',
  scheduleStart: '',
  scheduleEnd: '',
  requiredHours: '',
  totalSlots: '10',
  applicationDeadline: '',
  // The mentor this posting hands its trainees to. Optional on purpose: a
  // posting can be published before the mentor is settled, and the applicant
  // simply sees "not assigned yet" until one is picked.
  mentorId: '',
  status: 'Draft'
};

const SLOT_OPTIONS = PROGRAM_SLOT_OPTIONS.map((value) => ({ value: String(value), label: `${value} slots` }));
const ORGANIZATION_OPTIONS = PARTNER_ORGANIZATIONS.map((partner) => partner.name);

export function AdminOpportunities() {
  const { state, dispatch, refreshData } = useApp();
  const { opportunities, users } = state;
  const [searchParams] = useSearchParams();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [formData, setFormData] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [savingMentor, setSavingMentor] = useState('');
  // Which posting's mentor is currently being re-picked. A posting that already
  // has a mentor shows it as a settled fact, not as an open dropdown - the
  // control only appears when the admin asks to change it.
  const [editingMentor, setEditingMentor] = useState('');

  useEffect(() => {
    cleanupExpiredEvents().catch(() => undefined);
  }, []);

  /**
   * The mentors a posting can be assigned to.
   *
   * Sourced from the real `users` rows - there is no separate mentor registry
   * to keep in step - and narrowed to accounts that are actually usable:
   * role MENTOR, and not explicitly deactivated. A mentor whose `is_active`
   * was never set is treated as available, because most rows predate the flag.
   */
  const mentorOptions = useMemo(
    () => (users || [])
      .filter((user) => isMentorRole(user.role) && user.isActive !== false)
      .map((user) => ({
        value: user.id,
        label: describeMentorOption(user)
      }))
      .sort((left, right) => left.label.localeCompare(right.label)),
    [users]
  );

  const mentorNameOf = useMemo(() => {
    const map = new Map();
    (users || []).forEach((user) => {
      map.set(user.id, user.fullName || user.full_name || user.email || 'Mentor');
    });
    return map;
  }, [users]);

  const visibleOpportunities = useMemo(() => {
    if (searchParams.get('status') === 'active') return opportunities.filter((item) => isEventActive(item));
    return opportunities;
  }, [opportunities, searchParams]);

  const schedulePreview = useMemo(
    () => formatScheduleRange(formData.scheduleStart, formData.scheduleEnd),
    [formData.scheduleStart, formData.scheduleEnd]
  );

  const handleChange = (event) => {
    const { name, value } = event.target;
    setFormData((previous) => ({ ...previous, [name]: value }));
    setErrors((previous) => ({ ...previous, [name]: '' }));
  };

  const validate = () => {
    const nextErrors = {};
    if (!formData.title.trim()) nextErrors.title = 'Title is required';
    if (!formData.organization.trim()) nextErrors.organization = 'Organization is required';
    if (!formData.description.trim()) nextErrors.description = 'Description is required';
    if (!formData.location.trim()) nextErrors.location = 'Location is required';
    if (!formData.duration.trim()) nextErrors.duration = 'Duration is required';
    if (!formData.totalSlots || Number(formData.totalSlots) < 1) nextErrors.totalSlots = 'Select at least 1 slot';
    if (!formData.applicationDeadline) nextErrors.applicationDeadline = 'Application deadline is required';
    if (formData.requiredHours && Number(formData.requiredHours) < 0) nextErrors.requiredHours = 'Hours cannot be negative';
    if (formData.scheduleStart && formData.scheduleEnd && formData.scheduleEnd < formData.scheduleStart) {
      nextErrors.scheduleEnd = 'End date must be on or after the start date';
    }
    return nextErrors;
  };

  const closeModal = (force = false) => {
    if (saving && !force) return;
    setShowCreateModal(false);
    setFormData(emptyForm);
    setErrors({});
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const nextErrors = validate();
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    try {
      setSaving(true);
      const total = Math.max(1, Number(formData.totalSlots) || 0);
      const saved = await createOpportunity({
        title: formData.title.trim(),
        // Shown on the applicant's card as the role they applied for.
        position: formData.position.trim() || undefined,
        organization: formData.organization.trim(),
        description: formData.description.trim(),
        category: 'OJT',
        location: formData.location.trim(),
        setup: formData.setup,
        duration: formData.duration.trim(),
        schedule: schedulePreview || undefined,
        // Structured dates: the card flips to Done on its own once schedule_end
        // has passed, so the human-readable `schedule` string is not enough.
        scheduleStart: formData.scheduleStart || undefined,
        scheduleEnd: formData.scheduleEnd || undefined,
        requiredHours: Number(formData.requiredHours) || 0,
        totalSlots: total,
        availableSlots: total,
        applicationDeadline: formData.applicationDeadline,
        mentorId: formData.mentorId || null,
        status: formData.status
      });
      dispatch({ type: 'ADD_OPPORTUNITY', payload: saved });
      showToast('OJT Posting created.', 'success');
      await refreshData().catch(() => undefined);
      window.dispatchEvent(new Event(DASHBOARD_DATA_CHANGED_EVENT));
      closeModal(true);
    } catch (error) {
      console.error('Create opportunity error:', error);
      showToast(error.message || 'Failed to save opportunity.', 'error');
    } finally {
      setSaving(false);
    }
  };

  /**
   * Re-assign the mentor on an existing posting.
   *
   * Saved on its own rather than through a full edit form: a posting is often
   * published before its mentor is settled, and making the admin re-submit
   * every field to change one is how that field ends up stale.
   *
   * Applications already filed keep the mentor they were made against - each
   * application row carries its own snapshot, so re-assigning a posting never
   * rewrites the record of who an existing applicant was placed with.
   */
  const assignMentor = async (opportunity, mentorId) => {
    setSavingMentor(opportunity.id);
    try {
      const updated = await updateOpportunity(opportunity.id, { mentorId: mentorId || null });
      dispatch({ type: 'UPDATE_OPPORTUNITY', payload: { ...opportunity, ...updated } });

      // Applications filed before this posting had a mentor carry NULL, and
      // the snapshot rule means nothing fills them in later. This closes that
      // gap without touching any application that already records a mentor.
      const filled = mentorId
        ? await backfillApplicationMentors(opportunity.id, mentorId)
        : 0;

      // Collapse back to the settled state only once the write is known to
      // have landed. A failure keeps the picker open so the value on screen is
      // still the one being worked on.
      setEditingMentor('');

      showToast(
        mentorId
          ? `Mentor assigned to this posting${filled > 0 ? ` and to ${filled} existing application${filled === 1 ? '' : 's'}` : ''}.`
          : 'Mentor cleared from this posting.',
        'success'
      );
      window.dispatchEvent(new Event(DASHBOARD_DATA_CHANGED_EVENT));
    } catch (error) {
      console.error('Assign mentor error:', error);
      showToast(error.message || 'The mentor could not be saved.', 'error');
    } finally {
      setSavingMentor('');
    }
  };

  return (
    <div className="admin-page">
      <div className="page-header">
        <h1 className="page-title">OJT Postings</h1>
        <p className="page-subtitle">Create concise, persistent listings. Expired postings are automatically hidden.</p>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
        <span className="muted-cell">{visibleOpportunities.length} listing{visibleOpportunities.length === 1 ? '' : 's'}</span>
        <Button onClick={() => setShowCreateModal(true)}>Create OJT Posting</Button>
      </div>

      <div className="posting-list">
        {visibleOpportunities.length === 0 ? (
          <Card><div className="posting-empty"><p className="no-data">No OJT postings found.</p></div></Card>
        ) : visibleOpportunities.map((opportunity) => {
          const slots = getEventSlotState(opportunity);
          return (
            <Card key={opportunity.id} className="posting-card">
              <div className="posting-card-head">
                <div>
                  <h3 className="posting-card-title">{opportunity.title}</h3>
                  <p className="posting-card-org">{opportunity.organization}</p>
                  <p className="no-data posting-card-blurb">{(opportunity.description || '').substring(0, 120)}{opportunity.description?.length > 120 ? '...' : ''}</p>
                  <div className="admin-card-meta">
                    <span><span className="meta-icon-svg"><Icon name="pin" size={15} /></span>{opportunity.location || '--'}</span>
                    <span><span className="meta-icon-svg"><Icon name="users" size={15} /></span>{slots.available} of {slots.total} slots remaining</span>
                    <span><span className="meta-icon-svg"><Icon name="clock" size={15} /></span>{opportunity.duration || opportunity.schedule || '--'}</span>
                  </div>

                  {/* One mentor per posting, and once it is set that is a fact
                      about the posting rather than a control to look at. The
                      picker is replaced by the assignment itself plus a Change
                      action, so a card can never read "Not assigned" while it
                      silently holds a mentor. */}
                  <div className="posting-mentor-row">
                    <span className="posting-mentor-label">Assigned mentor</span>

                    {opportunity.mentorId && editingMentor !== opportunity.id ? (
                      <>
                        <span className="posting-mentor-chip">
                          <Icon name="user" size={14} />
                          {mentorNameOf.get(opportunity.mentorId) || 'Mentor'}
                        </span>
                        <button
                          type="button"
                          className="posting-mentor-change"
                          onClick={() => setEditingMentor(opportunity.id)}
                          disabled={savingMentor === opportunity.id}
                        >
                          Change
                        </button>
                      </>
                    ) : (
                      <>
                        <select
                          id={`posting-mentor-${opportunity.id}`}
                          className="form-select posting-mentor-select"
                          value={opportunity.mentorId || ''}
                          disabled={savingMentor === opportunity.id || mentorOptions.length === 0}
                          aria-label={`Assigned mentor for ${opportunity.title}`}
                          onChange={(event) => assignMentor(opportunity, event.target.value)}
                        >
                          <option value="">Not assigned</option>
                          {mentorOptions.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                        {opportunity.mentorId && (
                          <button
                            type="button"
                            className="posting-mentor-change"
                            onClick={() => setEditingMentor('')}
                            disabled={savingMentor === opportunity.id}
                          >
                            Cancel
                          </button>
                        )}
                      </>
                    )}

                    {savingMentor === opportunity.id && (
                      <span className="posting-mentor-saving">Saving…</span>
                    )}
                    {mentorOptions.length === 0 && (
                      <span className="posting-mentor-saving">
                        No mentor accounts yet - add one under Mentors.
                      </span>
                    )}
                  </div>
                </div>
                <Badge status={opportunity.status}>{isEventActive(opportunity) ? opportunity.status : 'Expired'}</Badge>
              </div>
            </Card>
          );
        })}
      </div>

      <Modal isOpen={showCreateModal} onClose={() => closeModal()} title="Create New OJT Posting">
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxHeight: '70vh', overflowY: 'auto', padding: '4px' }}>
          <Input label="Posting Title" name="title" value={formData.title} onChange={handleChange} error={errors.title} required />
          <Input
            label="Position / Role"
            name="position"
            value={formData.position}
            onChange={handleChange}
            placeholder="e.g. Software Engineer, Barista"
            help="Shown on the applicant's card as the role they applied for. Leave blank if the title already names it."
          />
          <Select label="Organization" name="organization" value={formData.organization} onChange={handleChange} error={errors.organization} options={ORGANIZATION_OPTIONS} placeholder="Select partner organization" required />
          <Textarea label="Description" name="description" value={formData.description} onChange={handleChange} error={errors.description} rows={4} required />
          <Input label="Location" name="location" value={formData.location} onChange={handleChange} error={errors.location} required />
          <Select label="Setup" name="setup" value={formData.setup} onChange={handleChange} options={['On-site', 'Remote', 'Hybrid']} />
          <Input label="Duration" name="duration" value={formData.duration} onChange={handleChange} error={errors.duration} placeholder="e.g., 3 months" required />
          <div>
            <span className="form-label">Schedule Range (optional)</span>
            <div className="schedule-range-grid">
              <DateField name="scheduleStart" value={formData.scheduleStart} onChange={handleChange} error={errors.scheduleStart} aria-label="Schedule start date" />
              <DateField name="scheduleEnd" value={formData.scheduleEnd} onChange={handleChange} error={errors.scheduleEnd} min={formData.scheduleStart || undefined} aria-label="Schedule end date" />
            </div>
            {schedulePreview && (
              <div className="schedule-preview" aria-live="polite" style={{ marginTop: '8px' }}>
                Selected schedule: {schedulePreview}
              </div>
            )}
          </div>
          <Input label="Required Hours (optional)" type="number" name="requiredHours" value={formData.requiredHours} onChange={handleChange} error={errors.requiredHours} min="0" />
          <Select label="Total Slots" name="totalSlots" value={formData.totalSlots} onChange={handleChange} error={errors.totalSlots} options={SLOT_OPTIONS} placeholder="Select total slots" help="Available slots start equal to total slots and decrement automatically on each application." required />
          <DateField label="Application Deadline" name="applicationDeadline" value={formData.applicationDeadline} onChange={handleChange} error={errors.applicationDeadline} min={todayIso()} required />
          <Select
            label="Assigned Mentor"
            name="mentorId"
            value={formData.mentorId}
            onChange={handleChange}
            options={mentorOptions}
            placeholder={mentorOptions.length ? 'Select a mentor' : 'No mentor accounts yet'}
            disabled={mentorOptions.length === 0}
            help="The applicant sees this mentor on the posting and in the application form. It can be changed later from the posting card."
          />
          <Select label="Status" name="status" value={formData.status} onChange={handleChange} options={['Draft', 'Published']} />
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
            <Button type="button" variant="outline" onClick={() => closeModal()} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save OJT Posting'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
