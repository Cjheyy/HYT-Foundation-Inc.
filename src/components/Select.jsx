import { useId } from 'react';

export function Select({ 
  label, 
  error, 
  help, 
  options = [],
  value,
  onChange,
  required = false,
  disabled = false,
  placeholder = 'Select an option',
  className = '',
  ...props 
}) {
  // Same wiring as Input and Textarea, and for the same reason. This component
  // was the one that never got it: the label was a <label> with no `for` and the
  // <select> had no `id`, so the two were only visually adjacent. A screen
  // reader announced every dropdown in the portal with no name at all - just the
  // selected option - and clicking the label did not focus the control.
  const generatedId = useId();
  const selectId = props.id || `select-${generatedId}`;
  const errorId = `${selectId}-error`;
  const helpId = `${selectId}-help`;
  // A caller may pass its own `aria-describedby`. It has to be taken out of the
  // spread and merged, not left in it: `{...rest}` comes last in the JSX below,
  // so a raw value there would replace the merged one and drop the error link.
  const { 'aria-describedby': ariaDescribedBy, ...rest } = props;
  const describedBy = [ariaDescribedBy, error ? errorId : null, help && !error ? helpId : null]
    .filter(Boolean)
    .join(' ') || undefined;

  return (
    <div className="form-group">
      {label && (
        <label className="form-label" htmlFor={selectId}>
          {label}
          {required && <span className="required-marker" aria-hidden="true"> *</span>}
        </label>
      )}
      <select
        id={selectId}
        value={value}
        onChange={onChange}
        required={required}
        disabled={disabled}
        className={`form-select ${className} ${error ? 'error' : ''}`}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        {...rest}
      >
        <option value="">{placeholder}</option>
        {options.map((option, index) => (
          <option 
            key={index} 
            value={typeof option === 'string' ? option : option.value}
          >
            {typeof option === 'string' ? option : option.label}
          </option>
        ))}
      </select>
      {error && <div className="form-error" id={errorId} role="alert">{error}</div>}
      {help && !error && <div className="form-help" id={helpId}>{help}</div>}
    </div>
  );
}
