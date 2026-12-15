import { SENSORS } from '../data/farm'
import { sensorIds, type Alert, type FarmState, type SensorId, type SensorStatus } from '../types/farm'
import { makeId, numberText } from '../utils/format'
import { sensorStatus } from './sensors'

export function addAlert(state: FarmState, alert: Omit<Alert, 'id' | 'read' | 'acknowledged'>) {
  if (alert.key && state.alerts.some(item => item.key === alert.key && !item.resolved)) return state
  const muted = alert.severity === 'info' ? !state.settings.notifications.events : alert.severity === 'warning' && !state.settings.notifications.warnings
  const live = alert.live ?? (!state.settings.demo || alert.description.startsWith('AI model.'))
  return { ...state, alerts: [{ ...alert, live, id: makeId(alert.category, alert.at), read: muted, acknowledged: false }, ...state.alerts].slice(0, 1000) }
}

export function resolveCondition(state: FarmState, key: string) {
  if (!state.alerts.some(alert => alert.key === key && !alert.resolved)) return state
  return { ...state, alerts: state.alerts.map(alert => alert.key === key ? { ...alert, resolved: true } : alert) }
}

export function mergeAlert(existing: Alert | undefined, incoming: Alert): Alert {
  if (!existing) return incoming
  return {
    ...incoming,
    read: existing.read || incoming.read,
    acknowledged: existing.acknowledged || incoming.acknowledged,
    resolved: Boolean(existing.resolved || incoming.resolved),
  }
}

export function sensorAlerts(
  state: FarmState,
  now: number,
  previousStatuses?: Partial<Record<SensorId, SensorStatus>>,
) {
  return sensorIds.reduce((next, id) => {
    const status = sensorStatus(next, id, now)
    const { label, unit } = SENSORS[id]
    const value = next.sensors[id].value
    const target = next.settings.thresholds[id]
    const low = value !== null && value < target.min
    let condition: Omit<Alert, 'id' | 'read' | 'acknowledged' | 'key'> | undefined
    if (status === 'warning' || status === 'critical') {
      condition = {
        category: id === 'reservoir' && (low || status === 'critical') ? 'Low reservoir' : 'Environment',
        title: status === 'critical' ? 'Water reservoir at safety cutoff' : `${label} ${low ? 'below' : 'above'} target`,
        description: `${numberText(value ?? 0)} ${unit} recorded. Target range is ${target.min}–${target.max} ${unit}.`,
        severity: status, at: now, route: id === 'reservoir' ? '/automation' : '/environment',
      }
    } else if (status === 'stale' || status === 'invalid' || status === 'empty') {
      condition = { category: 'System', title: `${label} reading ${status === 'empty' ? 'missing' : status}`, description: 'Check the sensor connection and calibration before relying on this reading.', severity: 'warning', at: now, route: '/environment' }
    }
    const prefix = `${state.settings.demo ? '' : 'live-'}sensor-${id}-`
    const key = prefix + (status === 'warning' ? low ? 'low' : 'high' : status)
    for (const alert of next.alerts) {
      if (alert.key?.startsWith(prefix) && alert.key !== key && !alert.resolved) next = resolveCondition(next, alert.key)
    }
    if (previousStatuses && previousStatuses[id] === status) return next
    return condition ? addAlert(next, { ...condition, key, live: !state.settings.demo }) : next
  }, state)
}
