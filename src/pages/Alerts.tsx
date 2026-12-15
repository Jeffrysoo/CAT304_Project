import { useState } from 'react'
import { Bell, CheckCheck } from 'lucide-react'
import { AlertCard, Button, EmptyState, PageHeading, Pagination, Panel } from '../components/kit'
import { useFarm } from '../hooks/useFarm'
import { setAlertStatus } from '../services/farm'
import type { AlertCategory, Severity } from '../types/farm'

const categories: AlertCategory[] = ['Environment', 'Freshness', 'Disease', 'Low reservoir', 'Device connection', 'Irrigation', 'Fertilization', 'System']

export function Alerts() {
  const { state, change } = useFarm()
  const [category, setCategory] = useState<AlertCategory | 'all'>('all')
  const [severity, setSeverity] = useState<Severity | 'all'>('all')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [unacknowledgedOnly, setUnacknowledgedOnly] = useState(false)
  const [page, setPage] = useState(0)
  const unread = state.alerts.filter(alert => !alert.read).length
  const alerts = state.alerts.filter(alert => (category === 'all' || alert.category === category) && (severity === 'all' || alert.severity === severity) && (!unreadOnly || !alert.read) && (!unacknowledgedOnly || (alert.severity !== 'info' && !alert.acknowledged)))
  const lastPage = Math.max(0, Math.ceil(alerts.length / 100) - 1)
  const visiblePage = Math.min(page, lastPage)
  return <>
    <PageHeading title="Alerts" description="Review farm conditions, plant health warnings and equipment events." action={<Button icon={CheckCheck} variant="primary" disabled={unread === 0} onClick={() => change(farm => setAlertStatus(farm, null), 'All notifications marked as read.')}>Mark All as Read</Button>} />
    <Panel title="Alert Centre" subtitle={`${unread} unread · ${alerts.length} matching`}>
      <div className="filter-line form-grid">
        <label>Category<select value={category} onChange={event => { setCategory(event.target.value as AlertCategory | 'all'); setPage(0) }}><option value="all">All categories</option>{categories.map(item => <option key={item}>{item}</option>)}</select></label>
        <label>Severity<select value={severity} onChange={event => { setSeverity(event.target.value as Severity | 'all'); setPage(0) }}><option value="all">All severities</option><option value="critical">Critical</option><option value="warning">Warning</option><option value="info">Information</option></select></label>
        <div className="button-row align-end">
          <label className="check-row"><input type="checkbox" checked={unreadOnly} onChange={event => { setUnreadOnly(event.target.checked); setPage(0) }} /> Unread only</label>
          <label className="check-row"><input type="checkbox" checked={unacknowledgedOnly} onChange={event => { setUnacknowledgedOnly(event.target.checked); setPage(0) }} /> Unacknowledged only</label>
        </div>
      </div>
      {alerts.length ? <>
        {alerts.slice(visiblePage * 100, visiblePage * 100 + 100).map(alert => <AlertCard key={alert.id} alert={alert} onRead={() => change(farm => setAlertStatus(farm, alert.id), 'Notification marked as read.')} onAcknowledge={() => change(farm => setAlertStatus(farm, alert.id, true), 'Warning acknowledged.')} />)}
        <Pagination page={visiblePage} totalPages={lastPage + 1} onChange={setPage} />
      </> : <EmptyState title="No matching alerts" detail="Try adjusting the filters to view other alerts." icon={Bell} />}
    </Panel>
  </>
}
