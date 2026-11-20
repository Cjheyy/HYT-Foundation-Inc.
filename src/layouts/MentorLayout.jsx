import { StudentLayout } from './StudentLayout';
import { MENTOR_NAV } from '../utils/portalNav';

/**
 * Mentor portal shell.
 *
 * Deliberately the same component tree as the student portal - same sidebar,
 * header, theme toggle and profile modal - with the mentor nav model and base
 * path.  Reusing it means a fix to the shell (focus order, mobile drawer,
 * logout) lands in all three portals at once instead of drifting.
 */
export function MentorLayout({ children }) {
  return (
    <StudentLayout nav={MENTOR_NAV} basePath="/mentor">
      {children}
    </StudentLayout>
  );
}
