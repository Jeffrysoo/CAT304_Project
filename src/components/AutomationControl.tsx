import { useState, type ReactNode } from 'react'
import { EmptyState, Pagination, Panel, StatusBadge } from './kit'

export function AutomationControl({ name, description, status, children }: { name: string; description: string; status: string; children: ReactNode }) {
  return <Panel title={name} subtitle={description} action={<StatusBadge tone={status === 'Offline' ? 'unavailable' : 'normal'}>{status}</StatusBadge>}>{children}</Panel>
}

export function AutomationHistory({ items }: { items: { id: string; title: string; when: string }[] }) {
  const [page, setPage] = useState(0)
  if (!items.length) return <EmptyState title="No sessions yet" />
  const lastPage = Math.max(0, Math.ceil(items.length / 5) - 1)
  const visiblePage = Math.min(page, lastPage)
  return <>
    <ul className="result-history">{items.slice(visiblePage * 5, visiblePage * 5 + 5).map(item => <li key={item.id}><div><strong>{item.title}</strong><small>{item.when}</small></div></li>)}</ul>
    <Pagination page={visiblePage} totalPages={lastPage + 1} onChange={setPage} />
  </>
}
