import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Badge } from '../../components/Badge';
import { MentorQueue } from './MentorQueue';
import { buildStudentNameMap, listMentorCertificates, listMentorStudents } from '../../services/mentorService';

const fmtDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
};

const colorFor = (status) => {
  const value = String(status || '').toUpperCase();
  if (value === 'ISSUED') return 'green';
  if (value === 'REVOKED') return 'red';
  return 'gray';
};

/**
 * Mentor → Certificates.
 *
 * Read-only on purpose: issuance is an administrative act (it carries a
 * certificate number and signatories), so a mentor monitors what their students
 * received rather than minting duplicates.
 */
export function MentorCertificates() {
  const { state } = useApp();
  const mentorId = state.currentUser?.id;

  const [rows, setRows] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!mentorId) return;
    setLoading(true);
    setError('');
    try {
      const [certificateRows, studentRows] = await Promise.all([
        listMentorCertificates(mentorId),
        listMentorStudents(mentorId)
      ]);
      setRows(certificateRows);
      setStudents(studentRows);
    } catch (loadError) {
      console.error('[mentor] certificates load failed', loadError);
      setError(loadError.message || 'Could not load certificates.');
    } finally {
      setLoading(false);
    }
  }, [mentorId]);

  useEffect(() => { load(); }, [load]);

  const nameOf = useMemo(() => buildStudentNameMap(students), [students]);

  const columns = [
    { key: 'student', label: 'Student', render: (row) => nameOf.get(row.studentId) || 'Student' },
    { key: 'title', label: 'Certificate', render: (row) => row.title || row.certificateType || 'Certificate' },
    { key: 'number', label: 'Number', render: (row) => row.certificateNumber || '-' },
    { key: 'issued', label: 'Issued', render: (row) => fmtDate(row.issueDate) },
    {
      key: 'status',
      label: 'Status',
      render: (row) => <Badge color={colorFor(row.status)}>{row.status || 'Issued'}</Badge>
    }
  ];

  return (
    <MentorQueue
      title="Certificates"
      subtitle="Certificates issued to the students assigned to you."
      panelTitle="Issued certificates"
      pendingCount={rows.length}
      countLabel="issued"
      countTone={rows.length > 0 ? 'blue' : 'gray'}
      loading={loading}
      error={error}
      rows={rows}
      columns={columns}
      filterText={(row) => `${nameOf.get(row.studentId) || ''} ${row.title || ''} ${row.certificateNumber || ''}`}
      emptyTitle="No certificates yet"
      emptyMessage="A certificate appears here once an administrator issues one."
      onRefresh={load}
    />
  );
}

export default MentorCertificates;
