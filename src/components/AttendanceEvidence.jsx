import { useEffect, useState } from 'react';
import { getAttendancePhotoUrl } from '../services/supabaseService';
import { nearestOffice } from '../utils/geofence';
import { formatMeters, shortOfficeName } from '../utils/stampLines';
import './AttendanceEvidence.css';

/**
 * The evidence a clock-in or clock-out left behind: the picture and the place.
 *
 * Both are already stored on every attendance row (`photo_in_path`,
 * `photo_out_path`, `location_name`, `latitude`, `longitude`), but the trainee's
 * own portal never showed them, so a row read "08:59 - 17:01 - 8 hrs" with no
 * way to check that it was really them, really there. The administrator queue
 * has always shown both; this brings the same two facts to the person who
 * filed the request.
 *
 * The photo bucket is private, so nothing can render until a short-lived signed
 * URL comes back. Every failure degrades to a label rather than an empty box,
 * because "no photo was taken" and "the photo could not be opened" are
 * different facts and only one of them is the trainee's problem.
 */

/** One stored photo, as a thumbnail that opens full size. */
export function AttendancePhoto({ path, label = 'Attendance photo', onOpen }) {
  const [url, setUrl] = useState(null);
  const [status, setStatus] = useState(path ? 'loading' : 'missing');

  useEffect(() => {
    let alive = true;

    if (!path) {
      setUrl(null);
      setStatus('missing');
      return () => {
        alive = false;
      };
    }

    setStatus('loading');
    getAttendancePhotoUrl(path)
      .then((signed) => {
        if (!alive) return;
        setUrl(signed);
        setStatus(signed ? 'ready' : 'unavailable');
      })
      .catch(() => {
        if (alive) setStatus('unavailable');
      });

    return () => {
      alive = false;
    };
  }, [path]);

  if (status === 'missing') {
    return <span className="att-evidence-empty" title="No photo was captured for this clock action.">No photo</span>;
  }
  if (status === 'loading') {
    return <span className="att-evidence-empty">Loading...</span>;
  }
  if (status === 'unavailable' || !url) {
    return <span className="att-evidence-empty" title="The photo exists but could not be opened.">Unavailable</span>;
  }

  return (
    <button
      type="button"
      className="att-evidence-thumb"
      onClick={() => onOpen?.({ url, label })}
      title="Open the full photo"
    >
      <img src={url} alt={label} loading="lazy" />
    </button>
  );
}

/**
 * Where a clock action was recorded.
 *
 * `location_name` is what the server resolved when the request was made, so it
 * is shown as-is. The distance is derived from the stored coordinates against
 * the office pins, which is the same arithmetic the geofence used, so the two
 * can never disagree. Coordinates are read defensively: `Number(null)` is 0,
 * and a missing fix plotted at 0,0 would be reported as thousands of
 * kilometres away instead of "not recorded".
 */
export function AttendanceLocation({ log }) {
  const latitude = log?.latitude;
  const longitude = log?.longitude;
  const hasCoordinates = latitude !== null && latitude !== undefined && latitude !== ''
    && longitude !== null && longitude !== undefined && longitude !== '';

  const nearest = hasCoordinates ? nearestOffice(Number(latitude), Number(longitude)) : null;
  const place = shortOfficeName(log?.locationName) || shortOfficeName(nearest?.name) || null;

  if (!place && !nearest) {
    return <span className="att-evidence-empty">Not recorded</span>;
  }

  return (
    <span className="att-evidence-place">
      <span className="att-evidence-place-name">{place || 'Unnamed site'}</span>
      {nearest && (
        <span className="att-evidence-place-meta">{formatMeters(nearest.distance)} from the pin</span>
      )}
    </span>
  );
}

/**
 * Full-size view of one photo.
 *
 * Rendered by the page, not by the thumbnail: the thumbnails sit inside cards
 * that lift on hover (`transform`), and a `position: fixed` overlay inside a
 * transformed ancestor would be clipped to that card instead of the window.
 */
export function AttendancePhotoViewer({ photo, onClose }) {
  useEffect(() => {
    if (!photo) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [photo, onClose]);

  if (!photo) return null;

  return (
    <div
      className="att-evidence-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={photo.label || 'Attendance photo'}
      onClick={onClose}
    >
      <img src={photo.url} alt={photo.label || 'Attendance photo'} onClick={(event) => event.stopPropagation()} />
      <button
        type="button"
        className="att-evidence-viewer-close"
        onClick={onClose}
        aria-label="Close the photo"
      >
        Close
      </button>
    </div>
  );
}

export default AttendancePhoto;
