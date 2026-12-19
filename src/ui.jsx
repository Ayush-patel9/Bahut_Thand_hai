import { useEffect, useRef } from 'react';
import { ArrowRight, Check, ChevronDown, CircleAlert, Clock3, HeartHandshake, Layers3, Package, Shirt, X } from 'lucide-react';
import { dateTime, msg, t, tm } from './i18n.mjs';

export const itemIcons = { Blankets: Layers3, Jackets: Shirt, Sweaters: Shirt, 'Winter kits': Package };
export const itemColors = { Blankets: 'purple', Jackets: 'peach', Sweaters: 'mint', 'Winter kits': 'blue' };
export const statusNames = { return_due: msg('Return due'), returned_to_source: msg('Returned to source'), claimed: msg('Claimed'), missed: msg('Pickup missed'), open: msg('Needs a volunteer'), in_transit: msg('On the way'), delivered: msg('Delivered'), released: msg('Released') };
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
  return <Pill tone={{ Urgent: 'red', High: 'peach', Normal: 'neutral' }[priority]} dot>{t(priority)}</Pill>;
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
    // Keyboard users land back on the control that opened the dialog (or the page content if it is gone).
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      const target = opener?.isConnected ? opener : document.getElementById('main-content');
      target?.focus({ preventScroll: true });
    };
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
          <button className="icon-button" type="button" aria-label={t("Close dialog")} onClick={onClose} disabled={busy}><X size={19} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function ErrorMessage({ message }) {
  return message && <p className="error-message" role="alert"><CircleAlert size={17} aria-hidden="true" />{tm(message)}</p>;
}

export function Toast({ message, error, onClose }) {
  return (
    <div className={`toast ${error ? 'toast-error' : ''}`} role={error ? 'alert' : 'status'}>
      {error ? <CircleAlert size={20} /> : <Check size={20} />}
      <span>{tm(message)}</span>
      <button className="icon-button" type="button" aria-label={t("Dismiss message")} onClick={onClose}><X size={17} /></button>
    </div>
  );
}

export function relativeTime(timestamp) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(timestamp)) / 60_000));
  if (minutes < 1) return t('Just now');
  if (minutes < 60) return t('{minutes} min ago', { minutes });
  if (minutes < 1440) return t('{hours} hr ago', { hours: Math.floor(minutes / 60) });
  return dateTime(timestamp, { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
}

export function Timestamp({ at }) {
  return <time dateTime={at} title={dateTime(at, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata' })}><Clock3 size={13} aria-hidden="true" />{relativeTime(at)}</time>;
}

export function ScheduleTime({ at }) {
  return <time dateTime={at}>{dateTime(at, { dateStyle: 'medium', timeStyle: 'short' })}</time>;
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
  input.setCustomValidity(t('Choose a valid date and time in your time zone.'));
  input.reportValidity();
  return undefined;
}
