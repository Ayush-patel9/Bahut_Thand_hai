import { useEffect, useRef } from 'react';
import { ArrowRight, Check, ChevronDown, CircleAlert, Clock3, HeartHandshake, Layers3, Package, Shirt, X } from 'lucide-react';

export const itemIcons = { Blankets: Layers3, Jackets: Shirt, Sweaters: Shirt, 'Winter kits': Package };
export const itemColors = { Blankets: 'purple', Jackets: 'peach', Sweaters: 'mint', 'Winter kits': 'blue' };
export const statusNames = { return_due:'Return due', returned_to_source:'Returned to source', claimed: 'Claimed', missed: 'Pickup missed', open: 'Needs a volunteer', in_transit: 'On the way', delivered: 'Delivered', released: 'Released' };
export const statusColors = { return_due:'peach', returned_to_source:'mint', claimed: 'purple', missed: 'red', open: 'peach', in_transit: 'peach', delivered: 'mint', released: 'neutral' };

export function IconBox({ icon: Icon, tone = 'purple', size = 19, className = '' }) {
  return <span className={`icon-box tone-${tone} ${className}`}><Icon size={size} strokeWidth={1.8} aria-hidden="true" /></span>;
}

export function ItemIcon({ item }) {
  return <IconBox icon={itemIcons[item] || Package} tone={itemColors[item] || 'blue'} />;
}

export function Pill({ children, tone = 'neutral', dot = false }) {
  return <span className={`pill tone-${tone}`}>{dot && <i aria-hidden="true" />}{children}</span>;
}

export function Priority({ priority }) {
  return <Pill tone={{ Urgent: 'red', High: 'peach', Normal: 'neutral' }[priority]} dot>{priority}</Pill>;
}

export function Button({ children, icon: Icon, variant = 'secondary', trailing: End, className = '', ...props }) {
  return (
    <button className={`button button-${variant} ${className}`} type="button" {...props}>
      {Icon && <Icon size={16} strokeWidth={2} aria-hidden="true" />}
      {children}
      {End && <End size={16} strokeWidth={2} aria-hidden="true" />}
    </button>
  );
}

export function TextButton({ children, onClick }) {
  return <button className="text-button" type="button" onClick={onClick}>{children}<ArrowRight size={15} aria-hidden="true" /></button>;
}

export function Select({ children, ...props }) {
  return <span className="select-wrap"><select {...props}>{children}</select><ChevronDown size={15} aria-hidden="true" /></span>;
}

export function Empty({ title, description, action }) {
  return (
    <div className="empty">
      <IconBox icon={HeartHandshake} size={23} />
      <strong>{title}</strong>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function Dialog({ title, description, onClose, busy = false, children }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="dialog-title" aria-describedby={description ? 'dialog-description' : undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}>
      <div className="dialog-body">
        <div className="dialog-heading">
          <div>
            <h2 id="dialog-title">{title}</h2>
            {description && <p id="dialog-description">{description}</p>}
          </div>
          <button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose} disabled={busy}><X size={19} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function ErrorMessage({ message }) {
  return message && <p className="error-message" role="alert"><CircleAlert size={17} aria-hidden="true" />{message}</p>;
}

export function Toast({ message, error, onClose }) {
  return (
    <div className={`toast ${error ? 'toast-error' : ''}`} role={error ? 'alert' : 'status'}>
      {error ? <CircleAlert size={20} /> : <Check size={20} />}
      <span>{message}</span>
      <button className="icon-button" type="button" aria-label="Dismiss message" onClick={onClose}><X size={17} /></button>
    </div>
  );
}

export function relativeTime(timestamp) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(timestamp)) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} hr ago`;
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(timestamp));
}

export function Timestamp({ at }) {
  return <time dateTime={at} title={new Date(at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}><Clock3 size={13} aria-hidden="true" />{relativeTime(at)}</time>;
}

const scheduleFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function ScheduleTime({ at }) {
  return <time dateTime={at}>{scheduleFormat.format(new Date(at))}</time>;
}

export function localDateTime(at) {
  const date = new Date(at);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function readLocalTime(input) {
  input.setCustomValidity('');
  if (!input.value) return null;
  const date = new Date(input.value);
  if (Number.isFinite(date.getTime()) && localDateTime(date) === input.value) return date.toISOString();
  input.setCustomValidity('Choose a valid date and time in your time zone.');
  input.reportValidity();
  return undefined;
}
