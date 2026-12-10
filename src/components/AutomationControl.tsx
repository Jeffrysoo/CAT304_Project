import type { ReactNode } from 'react'
import { EmptyState, Panel, StatusBadge } from './kit'

export function AutomationControl({ name, description, status, children }: { name: string; description: string; status: string; children: ReactNode }) {
  return <Panel title={name} subtitle={description} action={<StatusBadge tone={status === 'Unavailable' ? 'unavailable' : 'normal'}>{status}</StatusBadge>}>{children}</Panel>
}

export function AutomationHistory({ items }: { items: { id: string; title: string; when: string }[] }) {
  return items.length ? <ul className="result-history">{items.map(item => <li key={item.id}><div><strong>{item.title}</strong><small>{item.when}</small></div></li>)}</ul> : <EmptyState title="No sessions yet" />
}
