import { useState } from 'react';
import { toast } from 'react-toastify';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';

/**
 * Shared reject-with-reason dialog.
 *
 * Every mentor decision that can be refused needs a note the student can read
 * (the database enforces 10 characters). Keeping the dialog in one place means
 * the minimum length, the wording and the disabled state cannot drift between
 * attendance, absences, OT and daily reports.
 */
export function MentorRejectModal({ open, onClose, onConfirm, title = 'Reject with a reason', busy = false }) {
  const [note, setNote] = useState('');

  const close = () => {
    setNote('');
    onClose();
  };

  const submit = async () => {
    const reason = note.trim();
    if (reason.length < 10) {
      toast.error('Please give a reason of at least 10 characters.');
      return;
    }
    await onConfirm(reason);
    setNote('');
  };

  return (
    <Modal isOpen={open} onClose={close} title={title}>
      <p className="mentor-muted" style={{ marginBottom: 12 }}>
        The student sees this note. It must be at least 10 characters.
      </p>
      <textarea
        className="form-input"
        rows={4}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        aria-label="Rejection reason"
        style={{ width: '100%', resize: 'vertical' }}
      />
      <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
        <Button variant="outline" onClick={close}>Cancel</Button>
        <Button onClick={submit} disabled={busy || note.trim().length < 10}>Reject</Button>
      </div>
    </Modal>
  );
}

export default MentorRejectModal;
