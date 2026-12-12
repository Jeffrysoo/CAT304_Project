import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { AlertCircle, Check, ChevronDown, CircleHelp, Inbox, X, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { dateText, titleCase } from '../utils/format'
import { ranges, type TimeRange } from '../data/farm'
import type { Alert, HistoryRecord, SensorStatus } from '../types/farm'

export const sensorStatusLabel: Record<SensorStatus, string> = {
  normal: 'In range', warning: 'Outside target', critical: 'Critical', unavailable: 'Disconnected',
  invalid: 'Invalid reading', stale: 'Outdated reading', empty: 'No reading',
}

export function StatusBadge({ children, tone = 'normal', dot = true }: { children: ReactNode; tone?: string; dot?: boolean }) {
  return <span className={'status-badge tone-' + tone}>{dot && <span aria-hidden="true" className="status-dot" />}{children}</span>
}

export function Button({ icon: Icon, variant = 'secondary', className = '', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon; variant?: 'primary' | 'secondary' | 'danger' | 'plain'; children: ReactNode }) {
  return <button type="button" {...props} className={`button button--${variant} ${className}`}>{Icon && <Icon size={17} aria-hidden="true" />}{children}</button>
}

export function ActionLink({ to, icon: Icon, children, primary }: { to: string; icon?: LucideIcon; children: ReactNode; primary?: boolean }) {
  return <Link className={`button button--${primary ? 'primary' : 'secondary'}`} to={to}>{Icon && <Icon size={17} aria-hidden="true" />}{children}</Link>
}

export function PageHeading({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{action && <div className="page-action">{action}</div>}</div>
}

export function Panel({ title, subtitle, action, children, className = '' }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`}><div className="panel-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>{children}</section>
}

export function EmptyState({ title, detail, icon: Icon = Inbox }: { title: string; detail?: string; icon?: LucideIcon }) {
  return <div className="empty-state"><Icon size={25} aria-hidden="true" /><strong>{title}</strong>{detail && <span>{detail}</span>}</div>
}

export function LoadingSkeleton({ label }: { label: string }) {
  return <div className="skeleton" role="status"><span>{label}</span><i /><i /></div>
}

export function RangeSelect({ value, onChange }: { value: TimeRange; onChange(value: TimeRange): void }) {
  return <label className="select-wrap range-select"><span className="sr-only">Historical range</span><select value={value} onChange={event => onChange(event.target.value as TimeRange)}>{ranges.map(range => <option key={range.value} value={range.value}>{range.label}</option>)}</select><ChevronDown size={15} aria-hidden="true" /></label>
}

export function Toggle({ label, detail, checked, onChange, disabled }: { label: string; detail?: string; checked: boolean; onChange(value: boolean): void; disabled?: boolean }) {
  return <label className="toggle-row"><span><strong>{label}</strong>{detail && <small>{detail}</small>}</span><input type="checkbox" role="switch" checked={checked} onChange={event => onChange(event.target.checked)} disabled={disabled} /><span className="toggle-track" aria-hidden="true" /></label>
}

export function ConfirmationDialog({ title, description, confirmLabel, danger, onCancel, onConfirm, children }: { title: string; description: string; confirmLabel: string; danger?: boolean; onCancel(): void; onConfirm(): void; children?: ReactNode }) {
  const element = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const detailId = useId()
  useEffect(() => {
    const dialog = element.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={element} className="dialog" aria-labelledby={titleId} aria-describedby={detailId} onCancel={event => { event.preventDefault(); onCancel() }}>
    <span className="dialog-icon">{danger ? <AlertCircle aria-hidden="true" /> : <CircleHelp aria-hidden="true" />}</span>
    <h2 id={titleId}>{title}</h2><p id={detailId}>{description}</p>
    {children}
    <div className="button-row"><Button onClick={onCancel} autoFocus>Cancel</Button><Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>{confirmLabel}</Button></div>
  </dialog>
}

export function ActivityTimeline({ records }: { records: HistoryRecord[] }) {
  if (records.length === 0) return <EmptyState title="No activity yet" detail="Farm events will appear here as activity is recorded." />
  return <ol className="timeline">{records.map(row => <li key={row.id}><span className="timeline-node" /><div><strong>{row.description}</strong><small>{row.source} · {dateText(row.at)}</small></div></li>)}</ol>
}

export function AlertCard({ alert, onRead, onAcknowledge, compact = false }: { alert: Alert; onRead?(): void; onAcknowledge?(): void; compact?: boolean }) {
  const Icon = alert.severity === 'info' ? Check : AlertCircle
  return <article className={`alert-item ${compact ? 'alert-item--compact' : ''}`}>
    <span className={`alert-icon tone-${alert.severity}`}><Icon size={18} aria-hidden="true" /></span>
    <div className="alert-content"><div className="alert-title"><Link to={alert.route}>{alert.title}</Link>{!alert.read && <span className="unread-dot" aria-label="Unread" />}</div>
    <p>{alert.description}</p><small>{dateText(alert.at)}{compact ? '' : ` · ${alert.category}`}</small></div>
    {!compact && <div className="alert-actions"><StatusBadge tone={alert.severity}>{titleCase(alert.severity)}</StatusBadge>
    {alert.acknowledged ? <small>Acknowledged</small> : alert.severity !== 'info' && <Button variant="plain" onClick={onAcknowledge}>Acknowledge</Button>}
    {!alert.read && <Button variant="plain" onClick={onRead}>Mark as read</Button>}</div>}
  </article>
}

export function FeedbackToast({ feedback, dismiss }: { feedback: { text: string; ok: boolean }; dismiss(): void }) {
  return <div className={`feedback ${feedback.ok ? '' : 'feedback--error'}`} role="status">
    {feedback.ok ? <Check size={18} aria-hidden="true" /> : <AlertCircle size={18} aria-hidden="true" />}
    <span>{feedback.text}</span><button className="icon-button" aria-label="Dismiss message" onClick={dismiss}><X size={17} /></button>
  </div>
}
