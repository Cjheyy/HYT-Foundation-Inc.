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
import { createProgram, cleanupExpiredEvents, isEventActive, getEventSlotState, updateProgram, backfillProgramApplicationMentors } from '../../services/supabaseService';
import { PROGRAM_CATEGORIES, PROGRAM_SLOT_OPTIONS, formatScheduleRange } from '../../utils/helpers';
import { isMentorRole, describeMentorOption } from '../../utils/roleTerms';
import { todayIso } from '../../utils/dateParts';
import { DA_UNITS } from '../../data/dreamAcademy';
import { showToast } from '../../utils/notifications';
import { DASHBOARD_DATA_CHANGED_EVENT } from '../../components/AdminDashboardMetrics';
import './Admin.css';

/**
 * Programmes ARE the Dream Academy units.
 *
 * `data/dreamAcademy.js` already holds the academy's real offering - the eight
 * units and the duties each one performs, which is exactly what the Home page
 * renders under "Unit Assignments".  Rather than duplicating that list in the
 * database, the add form reads it: picking a unit fills in the title and seeds
 * the description from the unit's duties, which the admin may then edit.
 *
 * There is deliberately no required-hours field - programmes do not carry one - * and slots are entered by hand.
 */
const UNIT_OPTIONS = DA_UNITS.map((unit) => ({ value: unit.name, label: unit.name }));

const findUnit = (name) => DA_UNITS.find((unit) => unit.name === name) || null;

const describeUnit = (unit) => (
  unit ? `Service offered by the Dream Academy ${unit.name}:\n- ${unit.duties.join('\n- ')}` : ''
);

const emptyForm = {
  unit: '',
  title: '',
  position: '',
  description: '',
  category: 'General',
  scheduleStart: '',
  scheduleEnd: '',
  location: '',
  totalSlots: '10',
  applicationDeadline: '',
  status: 'Draft',
  mentorId: ''
};

const SLOT_OPTIONS = PROGRAM_SLOT_OPTIONS.map((value) => ({ value: String(value), label: `${value} slots` }));

export function AdminPrograms() {
  const { state, dispatch, refreshData } = useApp();
  const { programs, opportunities, users } = state;
  const [searchParams] = useSearchParams();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [formData, setFormData] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  // Per-card mentor state, mirroring OJT Postings: an assigned mentor is a
  // settled chip, not a dropdown that has to keep re-reading its own value.
  const [savingMentor, setSavingMentor] = useState('');
  const [editingMentor, setEditingMentor] = useState('');

  /**
   * The mentors a Trainee Posting can be assigned to.
   *
   * Same source and same narrowing as the OJT side: real `users` rows with role
   * MENTOR that are not explicitly deactivated. A mentor whose `is_active` was
   * never set counts as available, because most rows predate the flag.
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

  useEffect(() => {
    cleanupExpiredEvents().catch(() => undefined);
  }, []);

  const visiblePrograms = useMemo(() => {
    const query = searchParams.get('status');
    if (query === 'active') return programs.filter((program) => isEventActive(program));
    return programs;
  }, [programs, searchParams]);
  const activeOpportunities = useMemo(
    () => opportunities.filter((opportunity) => isEventActive(opportunity)),
    [opportunities]
  );

  const schedulePreview = useMemo(
    () => formatScheduleRange(formData.scheduleStart, formData.scheduleEnd),
    [formData.scheduleStart, formData.scheduleEnd]
  );

  const handleChange = (event) => {
    const { name, value } = event.target;
    setFormData((previous) => ({ ...previous, [name]: value }));
    setErrors((previous) => ({ ...previous, [name]: '' }));
  };

  /** Picking a unit is what names the programme and seeds its description. */
  const handleUnitChange = (event) => {
    const name = event.target.value;
    const unit = findUnit(name);
    setFormData((previous) => ({
      ...previous,
      unit: name,
      title: unit ? unit.name : '',
      description: unit ? describeUnit(unit) : previous.description
    }));
    setErrors((previous) => ({ ...previous, unit: '', title: '' }));
  };

  const validate = () => {
    const nextErrors = {};
    if (!formData.unit) nextErrors.unit = 'Select a Dream Academy unit';
    if (!formData.title.trim()) nextErrors.title = 'Title is required';
    if (!formData.description.trim()) nextErrors.description = 'Description is required';
    if (!formData.category) nextErrors.category = 'Select a category';
    if (!formData.scheduleStart) nextErrors.scheduleStart = 'Start date is required';
    if (!formData.scheduleEnd) nextErrors.scheduleEnd = 'End date is required';
    if (formData.scheduleStart && formData.scheduleEnd && formData.scheduleEnd < formData.scheduleStart) {
      nextErrors.scheduleEnd = 'End date must be on or after the start date';
    }
    if (!formData.location.trim()) nextErrors.location = 'Location is required';
    if (!formData.totalSlots || Number(formData.totalSlots) < 1) nextErrors.totalSlots = 'Select at least 1 slot';
    if (!formData.applicationDeadline) nextErrors.applicationDeadline = 'Application deadline is required';
    return nextErrors;
  };

  const closeModal = (force = false) => {
    if (saving && !force) return;
    setShowCreateModal(false);
    setFormData(emptyForm);
    setErrors({});
  };

  /**
   * Assign or clear the mentor on an existing Trainee Posting.
   *
   * Applications already filed against this programme carry NULL, because the
   * mentor is snapshotted at apply time and there was nothing to snapshot. The
   * backfill closes that gap for those rows only - `is('mentor_id', null)`
   * means an application that already records a mentor is never rewritten, so
   * re-assigning a posting cannot move an applicant away from the mentor who
   * has been reviewing their work.
   */
  const assignMentor = async (program, mentorId) => {
    setSavingMentor(program.id);
    try {
      const updated = await updateProgram(program.id, { mentorId: mentorId || null });
      dispatch({ type: 'UPDATE_PROGRAM', payload: { ...program, ...updated } });

      const filled = mentorId
        ? await backfillProgramApplicationMentors(program.id, mentorId)
        : 0;

      // Collapse to the settled chip only once the write is known to have
      // landed; a failure leaves the picker open on the value being worked on.
      setEditingMentor('');

      showToast(
        mentorId
          ? `Mentor assigned to this programme${filled > 0 ? ` and to ${filled} existing application${filled === 1 ? '' : 's'}` : ''}.`
          : 'Mentor cleared from this programme.',
        'success'
      );
      window.dispatchEvent(new Event(DASHBOARD_DATA_CHANGED_EVENT));
    } catch (error) {
      console.error('Assign programme mentor error:', error);
      showToast(error.message || 'The mentor could not be saved.', 'error');
    } finally {
      setSavingMentor('');
    }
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
      const schedule = schedulePreview || `${formData.scheduleStart} to ${formData.scheduleEnd}`;
      const total = Math.max(1, Number(formData.totalSlots) || 0);
      const saved = await createProgram({
        title: formData.title.trim(),
        position: formData.position.trim() || undefined,
        description: formData.description.trim(),
        category: formData.category,
        schedule,
        // The dates, not just the preview string: these are what let a
        // trainee's application turn Done on its own once the programme ends.
        scheduleStart: formData.scheduleStart || undefined,
        scheduleEnd: formData.scheduleEnd || undefined,
        location: formData.location.trim(),
        totalSlots: total,
        availableSlots: total,
        applicationDeadline: formData.applicationDeadline,
        status: formData.status,
        mentorId: formData.mentorId || null
      });
      dispatch({ type: 'ADD_PROGRAM', payload: saved });
      showToast('Program created.', 'success');
      await refreshData().catch(() => undefined);
      window.dispatchEvent(new Event(DASHBOARD_DATA_CHANGED_EVENT));
      closeModal(true);
    } catch (error) {
      console.error('Create program error:', error);
      showToast(error.message || 'Failed to save program.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="admin-page">
      <div className="page-header">
        <h1 className="page-title">Programs</h1>
        <p className="page-subtitle">Dream Academy programmes. Published programmes expire automatically after their deadline.</p>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
        <span className="muted-cell">{visiblePrograms.length} listing{visiblePrograms.length === 1 ? '' : 's'}</span>
        <Button onClick={() => setShowCreateModal(true)}>Create Program</Button>
      </div>

      <div style={{ display: 'grid', gap: '16px' }}>
        {visiblePrograms.length === 0 ? (
          <Card><div style={{ textAlign: 'center', padding: '40px' }}><p className="no-data">No programs or events found.</p></div></Card>
        ) : visiblePrograms.map((program) => {
          const slots = getEventSlotState(program);
          return (
            <Card key={program.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px' }}>
                <div>
                  <h3 style={{ fontSize: '18px', fontWeight: '600' }}>{program.title}</h3>
                  <p className="no-data" style={{ marginTop: '8px' }}>{(program.description || '').substring(0, 120)}{program.description?.length > 120 ? '...' : ''}</p>
                  <div className="admin-card-meta">
                    <span><span className="meta-icon-svg"><Icon name="calendar" size={15} /></span>{program.schedule || '--'}</span>
                    <span><span className="meta-icon-svg"><Icon name="pin" size={15} /></span>{program.location || '--'}</span>
                    <span><span className="meta-icon-svg"><Icon name="users" size={15} /></span>{slots.available} of {slots.total} slots remaining</span>
                    <span><span className="meta-icon-svg"><Icon name="clock" size={15} /></span>{program.applicationDeadline || 'No deadline'}</span>
                  </div>

                  {/* Mentor for this Trainee Posting. Once set it is a settled
                      chip with a Change action, not a select that could snap
                      back to "Not assigned" without anyone noticing. */}
                  <div className="posting-mentor-row">
                    <span className="posting-mentor-label">Assigned mentor</span>
                    {program.mentorId && editingMentor !== program.id ? (
                      <>
                        <span className="posting-mentor-chip">
                          <Icon name="user" size={14} />
                          {mentorNameOf.get(program.mentorId) || 'Mentor'}
                        </span>
                        <button
                          type="button"
                          className="posting-mentor-change"
                          onClick={() => setEditingMentor(program.id)}
                          disabled={savingMentor === program.id}
                        >
                          Change
                        </button>
                      </>
                    ) : (
                      <>
                        <select
                          id={`program-mentor-${program.id}`}
                          className="form-select posting-mentor-select"
                          value={program.mentorId || ''}
                          disabled={savingMentor === program.id || mentorOptions.length === 0}
                          onChange={(event) => assignMentor(program, event.target.value)}
                          aria-label={`Mentor for ${program.title}`}
                        >
                          <option value="">Not assigned</option>
                          {mentorOptions.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                        {program.mentorId && (
                          <button
                            type="button"
                            className="posting-mentor-change"
                            onClick={() => setEditingMentor('')}
                            disabled={savingMentor === program.id}
                          >
                            Cancel
                          </button>
                        )}
                      </>
                    )}
                    {savingMentor === program.id && (
                      <span className="posting-mentor-saving">Saving…</span>
                    )}
                    {mentorOptions.length === 0 && (
                      <span className="posting-mentor-saving">
                        No mentor accounts yet - create one under Mentors.
                      </span>
                    )}
                  </div>
                </div>
                <Badge status={program.status}>{isEventActive(program) ? program.status : 'Expired'}</Badge>
              </div>
            </Card>
          );
        })}
      </div>

      {searchParams.get('status') === 'active' && (
        <Card style={{ marginTop: '24px' }}>
          <h2 className="admin-section-title">Active Opportunities ({activeOpportunities.length})</h2>
          {activeOpportunities.length > 0 ? activeOpportunities.map((opportunity) => (
            <div key={opportunity.id} className="admin-item">
              <div className="admin-item-header">
                <div><strong>{opportunity.title}</strong><div className="admin-item-date">{opportunity.organization} · {opportunity.location || 'Location TBD'}</div></div>
                <Badge status={opportunity.status}>Active</Badge>
              </div>
            </div>
          )) : <p className="no-data">No active opportunities.</p>}
        </Card>
      )}

      <Modal isOpen={showCreateModal} onClose={() => closeModal()} title="Create New Program">
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxHeight: '70vh', overflowY: 'auto', padding: '4px' }}>
          <Select
            label="Dream Academy Unit"
            name="unit"
            value={formData.unit}
            onChange={handleUnitChange}
            error={errors.unit}
            options={UNIT_OPTIONS}
            placeholder="Select a unit"
            help="Programmes are the services the Dream Academy units provide. Picking a unit fills in the title and description below."
            required
          />
          <Input label="Program Title" name="title" value={formData.title} onChange={handleChange} error={errors.title} required />
          <Input
            label="Position / Role"
            name="position"
            value={formData.position}
            onChange={handleChange}
            placeholder="e.g. Barista, Service Crew"
            help="The role the trainee takes on. Shown on their application card."
          />
          <Textarea label="Description" name="description" value={formData.description} onChange={handleChange} error={errors.description} rows={4} required />
          <Select label="Category" name="category" value={formData.category} onChange={handleChange} error={errors.category} options={PROGRAM_CATEGORIES} placeholder="Select a category" required />
          <div>
            <span className="form-label">Schedule Range <span className="required-marker" aria-hidden="true"> *</span></span>
            <div className="schedule-range-grid">
              <DateField name="scheduleStart" value={formData.scheduleStart} onChange={handleChange} error={errors.scheduleStart} aria-label="Schedule start date" required />
              <DateField name="scheduleEnd" value={formData.scheduleEnd} onChange={handleChange} error={errors.scheduleEnd} min={formData.scheduleStart || undefined} aria-label="Schedule end date" required />
            </div>
            <div className="schedule-preview" aria-live="polite" style={{ marginTop: '8px' }}>
              {schedulePreview ? `Selected schedule: ${schedulePreview}` : 'Select a start and end date to preview the schedule.'}
            </div>
          </div>
          <Input label="Location" name="location" value={formData.location} onChange={handleChange} error={errors.location} required />
          <Select label="Total Slots" name="totalSlots" value={formData.totalSlots} onChange={handleChange} error={errors.totalSlots} options={SLOT_OPTIONS} placeholder="Select total slots" help="Available slots start equal to total slots and decrement automatically on each application." required />
          <DateField label="Application Deadline" name="applicationDeadline" value={formData.applicationDeadline} onChange={handleChange} error={errors.applicationDeadline} min={todayIso()} required />
          <Select
            label="Assigned Mentor"
            name="mentorId"
            value={formData.mentorId}
            onChange={handleChange}
            options={mentorOptions}
            placeholder={mentorOptions.length ? 'Select a mentor (optional)' : 'No mentor accounts yet'}
            disabled={mentorOptions.length === 0}
            help="Optional at creation - it can be set later from the programme card. The mentor is copied onto every application filed against this programme."
          />
          <Select label="Status" name="status" value={formData.status} onChange={handleChange} options={['Draft', 'Published']} />
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
            <Button type="button" variant="outline" onClick={() => closeModal()} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save Program'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
