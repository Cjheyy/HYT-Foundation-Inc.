import { Button } from './Button';
import { Icon } from './icons';

export function EmptyState({
  icon = 'file',
  title,
  message,
  action,
  actionText,
  onAction,
  // Default 3 keeps every existing caller exactly as it was. A page whose empty
  // state IS the page content - a listing with nothing in it - passes 2 instead,
  // because there an h3 directly under the page's h1 skips a heading level.
  headingLevel = 3
}) {
  const isIconName = typeof icon === 'string' && icon.length <= 20 && !/\p{Extended_Pictographic}/u.test(icon);
  const Heading = `h${Math.min(Math.max(headingLevel, 1), 6)}`;
  return (
    <div className="empty-state">
      <div className="empty-state-icon" aria-hidden="true">
        {isIconName ? <Icon name={icon} size={40} color="#9CA3AF" /> : icon}
      </div>
      <Heading className="empty-state-title">{title}</Heading>
      {message && <p className="empty-state-text">{message}</p>}
      {action && actionText && (
        <Button onClick={onAction}>{actionText}</Button>
      )}
    </div>
  );
}
