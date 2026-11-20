/**
 * The module shortcut tile.
 *
 * Every dashboard used to render its shortcuts as a bare `<button>` with an
 * icon and a label (`.action-button`), and the mentor dashboard rendered its
 * figures as a `<Card>` that did nothing when clicked.  Both shapes said
 * "this is a place you can go" without behaving like one: no href, no focus
 * ring, no arrow, no count.
 *
 * This is the one tile used by all three portals now.  It renders an `<a>`
 * through `<Link>`, so it is a real link - middle-click, ctrl-click and the
 * browser's own focus order all work without a keydown handler.  The whole
 * tile is the target, so there is no nested "Open" button to mis-click.
 */
import { Link } from 'react-router-dom';
import { Icon } from './icons';
import './ModuleCard.css';

/**
 * The grid wrapper.
 *
 * A `<nav>` rather than a `<div>`: these tiles are navigation, and the landmark
 * lets a screen reader jump straight to the shortcut set instead of walking
 * every dashboard card first. The `aria-label` is what distinguishes this
 * landmark from the sidebar's.
 */
export function ModuleGrid({ children, className = '', label = 'Module shortcuts' }) {
  return (
    <nav className={`module-grid ${className}`.trim()} aria-label={label}>
      {children}
    </nav>
  );
}

/**
 * @param to      Route the tile opens. Required - a tile with no destination
 *                is a button pretending to be a module, which is the bug this
 *                component exists to remove.
 * @param icon    An `icons.jsx` name.
 * @param label   The module name.
 * @param hint    One short line of context ("3 need attention").
 * @param count   Optional figure shown as a pill.  0 renders nothing: a "0"
 *                badge reads as a problem rather than as an empty queue.
 * @param tone    `neutral` (default), `warning` when the count is outstanding,
 *                `success` when the module is clear.
 */
export function ModuleCard({ to, icon, label, hint, count, tone = 'neutral', className = '' }) {
  const showCount = Number.isFinite(count) && count > 0;

  return (
    <Link
      to={to}
      className={`module-card module-card--${tone} ${className}`.trim()}
      aria-label={hint ? `${label}. ${hint}` : label}
    >
      <span className="module-card-top">
        <span className="module-card-icon" aria-hidden="true">
          <Icon name={icon} size={19} />
        </span>
        {showCount && (
          <span className="module-card-count">{count > 99 ? '99+' : count}</span>
        )}
      </span>
      <span className="module-card-label">{label}</span>
      {hint && <span className="module-card-hint">{hint}</span>}
      <span className="module-card-arrow" aria-hidden="true">&#8594;</span>
    </Link>
  );
}

export default ModuleCard;
