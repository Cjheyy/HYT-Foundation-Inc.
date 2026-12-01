import { useMemo, useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../config/supabase';
import { isPendingApplicationStatus, resolveUserName } from '../../services/supabaseService';
import { DASHBOARD_DATA_CHANGED_EVENT } from '../../components/AdminDashboardMetrics';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { 
  getOtRequests, 
  approveOtRequest, 
  rejectOtRequest 
} from '../../services/supabaseService';
import { describeError, formatDate } from '../../utils/helpers';
import { toast } from 'react-toastify';
import './Admin.css';

export function OtApprovals() {
  const { state, refreshData } = useApp();
  const [otRequests, setOtRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [showModal, setShowModal] = useState(false);
  const [modalAction, setModalAction] = useState(null);
  const [adminNote, setAdminNote] = useState('');
  const [noteError, setNoteError] = useState('');

  /**
   * `ot_requests` stores a `user_id` and nothing else - `getOtRequests()` does
   * not join `users`.  The page used to read the name from three different
   * places, so one student could appear as "Juan Santos" in the table,
   * "User 3f2a1b9c" in the processed table and a blank line in the modal.
   * Everything below goes through `studentName()` instead, backed by the
   * admin's `state.users` roster, so a request reads the same everywhere.
   */
  const peopleById = useMemo(() => {
    const map = new Map();
    (state.users || []).forEach((user) => {
      if (user?.id) map.set(user.id, user);
    });
    return map;
  }, [state.users]);

  const personOf = (request) => {
    if (!request) return null;
    if (request.user) return request.user;
    const id = request.userId || request.user_id || request.studentId || request.student_id;
    return (id && peopleById.get(id)) || null;
  };

  const studentName = (request) => {
    const person = personOf(request);
    if (person) {
      const resolved = resolveUserName(person, request);
      if (resolved && resolved !== 'Unknown user') return resolved;
    }
    return resolveUserName(request?.user, request);
  };

  const studentEmail = (request) => personOf(request)?.email || request?.user?.email || '';

  useEffect(() => {
    loadOtRequests();
    let timer;
    const refresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(loadOtRequests, 120);
    };
    const channel = supabase
      ?.channel(`admin-ot-approvals-${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ot_requests' }, refresh)
      .subscribe();
    return () => {
      window.clearTimeout(timer);
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  const loadOtRequests = async () => {
    try {
      setLoading(true);
      // Get all OT requests (might want to enhance service to get all, not just by user)
      const requests = await getOtRequests();
      setOtRequests(requests || []);
    } catch (error) {
      console.error('Error loading OT requests:', describeError(error), error);
      toast.error(`Failed to load OT requests: ${describeError(error)}`);
    } finally {
      setLoading(false);
    }
  };

  const openActionModal = (request, action) => {
    setSelectedRequest(request);
    setModalAction(action);
    setAdminNote('');
    setNoteError('');
    setShowModal(true);
  };

  const handleApprove = async () => {
    if (!selectedRequest) return;

    try {
      setActionLoading(true);
      await approveOtRequest(selectedRequest.id, adminNote.trim() || null);
      toast.success(' OT request approved! Hours added to student record.');
      setShowModal(false);
      await loadOtRequests();
      await refreshData().catch(() => undefined);
      window.dispatchEvent(new Event(DASHBOARD_DATA_CHANGED_EVENT));
    } catch (error) {
      console.error('Approve error:', describeError(error), error);
      toast.error(error.message || 'Failed to approve OT request');
    } finally {
      setActionLoading(false);
    }
  };

  const handleReject = async () => {
    if (!selectedRequest) return;

    // Rejection requires a note
    if (!adminNote || adminNote.trim().length < 10) {
      setNoteError('Rejection reason is required (at least 10 characters)');
      return;
    }

    try {
      setActionLoading(true);
      await rejectOtRequest(selectedRequest.id, adminNote.trim());
      toast.success('OT request rejected');
      setShowModal(false);
      await loadOtRequests();
      await refreshData().catch(() => undefined);
      window.dispatchEvent(new Event(DASHBOARD_DATA_CHANGED_EVENT));
    } catch (error) {
      console.error('Reject error:', describeError(error), error);
      toast.error(error.message || 'Failed to reject OT request');
    } finally {
      setActionLoading(false);
    }
  };

  const executeAction = () => {
    if (modalAction === 'approve') {
      handleApprove();
    } else if (modalAction === 'reject') {
      handleReject();
    }
  };

  const pendingRequests = otRequests.filter((request) => isPendingApplicationStatus(request.status));

  if (loading) {
    return (
      <div className="admin-page">
        <div className="loading-spinner">Loading...</div>
      </div>
    );
  }

  return (
    <div className="admin-page">
      <div className="page-header">
        <h1 className="page-title">OT/Extension Approvals</h1>
        <p className="page-subtitle">Review and approve overtime/extension requests</p>
      </div>

      <Card>
        <div className="card-header">
          <h2 className="card-title">Pending OT Requests</h2>
          <Badge color="yellow">{pendingRequests.length} Pending</Badge>
        </div>

        {pendingRequests.length > 0 ? (
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Date Requested</th>
                  <th>Hours Requested</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingRequests.map((request) => (
                  <tr key={request.id}>
                    <td>
                      <div className="student-info">
                        <div className="student-name">{studentName(request)}</div>
                        <div className="student-email">{studentEmail(request)}</div>
                      </div>
                    </td>
                    <td>{formatDate(request.createdAt)}</td>
                    <td>
                      <span className="hours-badge highlight">
                        +{request.requestedHours} hrs
                      </span>
                    </td>
                    <td className="reason-cell">
                      <div className="reason-text">{request.reason}</div>
                    </td>
                    <td><Badge status={request.status}>{request.status}</Badge></td>
                    <td>
                      <div className="action-buttons">
                        <Button 
                          size="sm" 
                          variant="success"
                          onClick={() => openActionModal(request, 'approve')}
                        >
                          ✓ Approve
                        </Button>
                        <Button 
                          size="sm" 
                          variant="danger"
                          onClick={() => openActionModal(request, 'reject')}
                        >
                          ✗ Reject
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <div className="empty-icon"></div>
            <h3>All Caught Up!</h3>
            <p>No pending OT requests to review</p>
          </div>
        )}
      </Card>

      {/* Recent Processed Requests */}
      <Card style={{ marginTop: '24px' }}>
        <div className="card-header">
          <h2 className="card-title">Recently Processed</h2>
        </div>

        {otRequests.filter((request) => !isPendingApplicationStatus(request.status)).length > 0 ? (
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Date</th>
                  <th>Hours</th>
                  <th>Status</th>
                  <th>Admin Note</th>
                </tr>
              </thead>
              <tbody>
                {otRequests
                  .filter((request) => !isPendingApplicationStatus(request.status))
                  .slice(0, 10)
                  .map((request) => (
                    <tr key={request.id}>
                      <td>{studentName(request)}</td>
                      <td>{formatDate(request.createdAt)}</td>
                      <td>+{request.requestedHours} hrs</td>
                      <td><Badge status={request.status}>{request.status}</Badge></td>
                      <td className="admin-note-cell">{request.adminNote || '--'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-state-text">No processed requests yet</p>
        )}
      </Card>

      {/* Action Modal */}
      <Modal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        title={modalAction === 'approve' ? 'Approve OT Request' : 'Reject OT Request'}
      >
        {selectedRequest && (
          <div>
            <div className="modal-info">
              <p><strong>Student:</strong> {studentName(selectedRequest)}</p>
              <p><strong>Requested Hours:</strong> +{selectedRequest.requestedHours} hrs</p>
              <p><strong>Reason:</strong></p>
              <div className="reason-box">{selectedRequest.reason}</div>
            </div>

            <div className="form-group" style={{ marginTop: '20px' }}>
              <label className="form-label">
                Admin Note {modalAction === 'reject' && <span className="required-marker" aria-hidden="true">*</span>}
              </label>
              <textarea
                className={`form-textarea ${noteError ? 'error' : ''}`}
                value={adminNote}
                onChange={(e) => {
                  setAdminNote(e.target.value);
                  setNoteError('');
                }}
                placeholder={
                  modalAction === 'approve' 
                    ? 'Optional note for approval...' 
                    : 'Required: Explain why this OT request is being rejected...'
                }
                rows="4"
              />
              {noteError && <div className="form-error">{noteError}</div>}
              {modalAction === 'reject' && (
                <div className="form-help">Minimum 10 characters required</div>
              )}
            </div>

            {modalAction === 'approve' && (
              <div className="approval-note" style={{ marginTop: '16px', padding: '12px', background: 'var(--info-surface)', borderRadius: '6px', color: '#075985' }}>
                <strong>Note:</strong> Approving will automatically add {selectedRequest.requestedHours} hours to the student's rendered hours.
              </div>
            )}

            <div className="modal-actions" style={{ marginTop: '24px' }}>
              <Button 
                variant={modalAction === 'approve' ? 'success' : 'danger'}
                onClick={executeAction}
                disabled={actionLoading}
              >
                {modalAction === 'approve' ? '✓ Approve & Add Hours' : '✗ Reject'}
              </Button>
              <Button 
                variant="ghost" 
                onClick={() => setShowModal(false)}
                disabled={actionLoading}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
