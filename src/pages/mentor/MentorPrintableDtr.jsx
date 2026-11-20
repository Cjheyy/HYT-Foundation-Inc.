import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { Select } from '../../components/Select';
import { DateField } from '../../components/DateField';
import { Icon } from '../../components/icons';
import { showToast } from '../../utils/notifications';
import { printHtmlDocument } from '../../utils/printDocument';
import { buildDtrHtml } from '../../utils/dtrDocument';
import { mergeDtrRows, resolveWorkplace } from '../../utils/dtrRows';
import {
  listMentorAttendance,
  listMentorOjtRecords,
  listMentorOpportunities,
  listMentorReports,
  listMentorStudents
} from '../../services/mentorService';
import './MentorDashboard.css';
import '../admin/DtrSummary.css';

const personName = (person) =>
  person?.fullName || person?.full_name || person?.email || person?.id || '';

const dayKey = (value) => {
  if (!value) return '';
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value).trim());
  if (match) return match[1];
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

/**
 * Mentor - Printable DTR.
 *
 * Same document builder as the admin's DTR summary (`buildDtrHtml`), so a
 * mentor's printout and the office copy cannot disagree.  Two differences:
 *
 *  - the trainee list is only the mentor's assigned students, and
 *  - the "Mentor / Supervisor" field is pre-filled with the mentor's own name,
 *    because that is the signature this sheet carries.
 *
 * Attendance, daily reports and OJT records are read once through the scoped
 * mentor service, then filtered in memory - re-picking a student must not hit
 * the network again.
 */
export function MentorPrintableDtr() {
  const { state } = useApp();
  const mentorId = state.currentUser?.id;
  const mentorName = personName(state.currentUser);

  const [students, setStudents] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [reports, setReports] = useState([]);
  const [ojtRecords, setOjtRecords] = useState([]);
  const [postings, setPostings] = useState([]);

  const [studentId, setStudentId] = useState('');
  const [supervisorName, setSupervisorName] = useState(mentorName);
  const [hrName, setHrName] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [frameHeight, setFrameHeight] = useState(1120);

  const loadAll = useCallback(async () => {
    if (!mentorId) return;
    setLoading(true);
    setLoadError('');
    try {
      const [studentRows, logRows, reportRows, ojtRows, postingRows] = await Promise.all([
        listMentorStudents(mentorId),
        listMentorAttendance(mentorId),
        listMentorReports(mentorId),
        // Only feeds the "Building / Office" column, so a failure here must not
        // blank the sheet.
        listMentorOjtRecords(mentorId).catch(() => []),
        listMentorOpportunities().catch(() => [])
      ]);
      setStudents(studentRows);
      setAttendance(logRows);
      setReports(reportRows);
      setOjtRecords(ojtRows);
      setPostings(postingRows);
    } catch (error) {
      console.error('[mentor] DTR load failed', error);
      setLoadError(error.message || 'Could not load attendance data.');
    } finally {
      setLoading(false);
    }
  }, [mentorId]);

  useEffect(() => { loadAll(); }, [loadAll]);

  // The signed-in user can resolve a tick after the first render, so the
  // supervisor field is filled in when the name arrives - but never overwritten
  // once the mentor has typed something else into it.
  useEffect(() => {
    setSupervisorName((current) => current || mentorName);
  }, [mentorName]);

  const studentOptions = useMemo(
    () => students
      .map((student) => ({ value: student.id, label: personName(student) || 'Student' }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    [students]
  );

  const selectedStudent = useMemo(
    () => students.find((student) => student.id === studentId) || null,
    [students, studentId]
  );

  const rows = useMemo(() => {
    if (!studentId) return [];
    const mine = attendance.filter((row) => (row.userId || row.user_id) === studentId);
    const merged = mergeDtrRows(mine, reports);
    if (!fromDate && !toDate) return merged;
    return merged.filter((row) => {
      const key = dayKey(row?.date);
      if (!key) return false;
      if (fromDate && key < fromDate) return false;
      if (toDate && key > toDate) return false;
      return true;
    });
  }, [attendance, fromDate, reports, studentId, toDate]);

  const requiredHours = selectedStudent?.requiredHours ?? selectedStudent?.required_hours ?? 0;

  const workplace = useMemo(
    () => resolveWorkplace(ojtRecords, postings, studentId),
    [ojtRecords, postings, studentId]
  );

  // The generated-at stamp follows the selection, not each keystroke - a clock
  // that ticks while the mentor is typing an HR name looks like the document is
  // rewriting itself.
  const [generatedAt, setGeneratedAt] = useState(() => new Date());
  useEffect(() => { setGeneratedAt(new Date()); }, [studentId, fromDate, toDate]);

  const dtrHtml = useMemo(() => {
    if (!selectedStudent) return '';
    return buildDtrHtml({
      user: selectedStudent,
      rows,
      requiredHours,
      workplace,
      mentorName: supervisorName,
      hrName,
      generatedAt
    });
  }, [generatedAt, hrName, requiredHours, rows, selectedStudent, supervisorName, workplace]);

  const handleFrameLoad = (event) => {
    try {
      const doc = event.currentTarget.contentDocument;
      if (!doc) return;
      const height = doc.documentElement?.scrollHeight || doc.body?.scrollHeight;
      if (height) setFrameHeight(height);
    } catch {
      /* keep the default height */
    }
  };

  const handlePrint = () => {
    if (!selectedStudent) {
      showToast('Select one of your students first.', 'warning');
      return;
    }
    if (!rows.length) {
      showToast('No attendance records in the selected range.', 'warning');
      return;
    }
    const opened = printHtmlDocument(dtrHtml, {
      title: `DTR - ${personName(selectedStudent)}`
    });
    if (!opened) {
      showToast('Could not open the print dialog. Please try again.', 'error');
    }
  };

  return (
    <div className="mentor-page dtr-summary-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Printable DTR</h1>
          <p className="page-subtitle">
            Daily Time Record of a student assigned to you. Print it or save it as a PDF.
          </p>
        </div>
      </div>

      <Card className="dtr-controls">
        <div className="dtr-control-grid">
          <Select
            label="Student"
            value={studentId}
            onChange={(event) => setStudentId(event.target.value)}
            options={studentOptions}
            placeholder={loading ? 'Loading...' : (studentOptions.length ? 'Select a student' : 'No students assigned')}
          />
          <DateField
            label="From date (optional)"
            name="fromDate"
            value={fromDate}
            onChange={(event) => setFromDate(event.target.value)}
          />
          <DateField
            label="To date (optional)"
            name="toDate"
            value={toDate}
            onChange={(event) => setToDate(event.target.value)}
          />
          <Input
            label="Mentor / Supervisor name"
            value={supervisorName}
            onChange={(event) => setSupervisorName(event.target.value)}
          />
          <Input
            label="HR Representative name"
            value={hrName}
            onChange={(event) => setHrName(event.target.value)}
          />
        </div>

        <div className="dtr-actions">
          <Button onClick={handlePrint} disabled={loading || !selectedStudent || !rows.length}>
            <Icon name="file" size={15} /> Print / Save as PDF
          </Button>
          <Button variant="ghost" onClick={loadAll} disabled={loading}>
            {loading ? 'Loading...' : 'Refresh data'}
          </Button>
          {(fromDate || toDate) && (
            <Button variant="ghost" onClick={() => { setFromDate(''); setToDate(''); }}>
              Clear dates
            </Button>
          )}
        </div>
      </Card>

      {loadError ? (
        <Card className="dtr-preview">
          <p className="dtr-empty dtr-error" role="alert">{loadError}</p>
        </Card>
      ) : !selectedStudent ? (
        <Card className="dtr-preview">
          <p className="dtr-empty">
            {loading
              ? 'Loading your students...'
              : 'Select one of your students to see the DTR preview.'}
          </p>
        </Card>
      ) : (
        <Card className="dtr-preview">
          <div className="card-header">
            <h2 className="card-title">Preview - {personName(selectedStudent)}</h2>
          </div>

          {rows.length === 0 ? (
            <p className="dtr-empty">No attendance records in the selected range.</p>
          ) : (
            <>
              <div className="dtr-frame-wrap">
                <iframe
                  className="dtr-frame"
                  title={`DTR preview - ${personName(selectedStudent)}`}
                  srcDoc={dtrHtml}
                  onLoad={handleFrameLoad}
                  style={{ height: `${frameHeight}px` }}
                />
              </div>
              <p className="dtr-note">
                This is the exact document that will be printed. Change the dates or the
                signatories and the preview follows. Print or save as PDF once it reads correctly.
              </p>
            </>
          )}
        </Card>
      )}
    </div>
  );
}

export default MentorPrintableDtr;
