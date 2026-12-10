import { DAY, DEVICES, HOUR, MINUTE, SENSORS, defaultSettings, deviceIds } from '../data/farm'
import { sensorIds, type Connection, type DeviceId, type FarmState, type Scenario, type SensorId, type SensorReading, type SensorSample, type Settings } from '../types/farm'
import { makeId } from '../utils/format'
import { analyze } from './analysis'
import { periodicCamera } from './camera'
import { stopFertilizing, tickFertilization } from './fertilization'
import { appendSample, record } from './history'
import { stopWatering, tickIrrigation } from './irrigation'
import { addAlert, resolveCondition, sensorAlerts } from './notifications'
import { demoSensors, refreshSensors } from './sensors'

const initialReading = (id: SensorId, now: number): SensorReading => ({ value: SENSORS[id].initial, at: now, quality: 'good', manual: false })

export function createFarm(now: number): FarmState {
  const sensors = Object.fromEntries(sensorIds.map(id => [id, initialReading(id, now)])) as FarmState['sensors']
  const devices = Object.fromEntries(deviceIds.map(id => [id, { label: DEVICES[id].name, connection: 'online', lastSeen: now }])) as FarmState['devices']
  const offsets = [...Array.from({ length: 30 * 24 }, (_, i) => (30 * 24 - i) * HOUR), ...Array.from({ length: 12 }, (_, i) => (11 - i) * 5 * MINUTE)]
  const samples: SensorSample[] = offsets.map((offset, i) => ({ at: now - offset, values: Object.fromEntries(sensorIds.map((id, j) => {
    const amplitude = [3.8, 2.2, 6, 1400, 0.28, 5][j]
    const shift = Math.sin(i * 0.59 + j) * 0.57 + Math.cos(i * 0.27 + j) * 0.43
    return [id, Number((SENSORS[id].initial + (offset === 0 ? 0 : shift * amplitude)).toFixed(id === 'ph' || id === 'temperature' ? 1 : 0))]
  })) }))
  const settings = defaultSettings(now)
  let state: FarmState = {
    version: 1, settings, sensors, devices, samples,
    snapshots: [12, 57, 102].map((minutes, index) => ({ id: 'seed-image-' + index, at: now - minutes * MINUTE, image: index % 2 })),
    analyses: [26, 24 * 60, 2 * 24 * 60, 4 * 24 * 60].map((minutes, index) => ({
      id: 'seed-fresh-' + index, kind: 'freshness', label: settings.freshnessLabels[0], score: [96, 94, 95, 91][index],
      at: now - minutes * MINUTE, source: 'Demo camera', explanation: 'The demo scenario shows fresh foliage.', attention: false,
    })),
    alerts: [], records: [], weather: { mode: 'normal', updatedAt: now - 5 * MINUTE },
    pump: null, dispenser: null, lastWatering: now - 3 * HOUR, lastFertilizing: now - 2 * DAY,
    fertilizerRuns: {}, emergency: false, lastSensorTick: now, lastCameraTick: now - 12 * MINUTE, rainHold: false,
  }
  state.analyses.push({ id: 'seed-disease', kind: 'disease', label: 'Healthy', score: 96, at: now - 26 * MINUTE, source: 'Demo camera', explanation: 'Continue routine visual checks and capture another image if appearance changes.', attention: false })
  for (const result of state.analyses) state = record(state, { at: result.at, type: result.kind, value: result.score ?? result.label, status: result.label, source: 'Demo analysis', description: result.explanation })
  for (const minutes of [28 * 1440, 12 * 1440, 5 * 1440, 180]) {
    const at = now - minutes * MINUTE
    state = record(state, { at, type: 'watering', value: 'Started', status: 'Completed', source: 'Automation', description: 'Automatic demo irrigation session.' })
    state = record(state, { at: at + 15_000, type: 'water', value: 1.125, status: 'Estimated', source: 'Automation', description: 'Estimated water use in litres.' })
  }
  state = record(state, { at: now - 2 * DAY, type: 'fertilizer', value: 12, status: 'Estimated', source: 'Automation', description: 'Estimated fertilizer use in mL.' })
  state = record(state, { at: now - 12 * MINUTE, type: 'camera', value: 'Snapshot', status: 'Captured', source: 'Demo camera', description: 'Demo plant image captured.' })
  state = addAlert(state, { at: now - 3 * HOUR, title: 'Irrigation cycle complete', description: 'The simulated morning watering session finished.', severity: 'info', category: 'Irrigation', route: '/automation' })
  state = addAlert(state, { at: now - 25 * MINUTE, title: 'Plant health check complete', description: 'The latest demo camera analysis shows healthy foliage.', severity: 'info', category: 'System', route: '/plant-health' })
  return { ...state, records: [...state.records].sort((a, b) => b.at - a.at) }
}

export function restartFarm(state: FarmState, now: number) {
  const stopped = stopWatering(state, now, 'Simulation restarted with pump off').state
  return stopFertilizing(stopped, now, 'Simulation restarted with dispenser off.').state
}

export function tickFarm(state: FarmState, now: number) {
  if (!state.settings.demo) return state
  let updated = refreshSensors(state, now)
  if (updated !== state) updated = appendSample(updated, demoSensors.snapshot(updated, now))
  if ((updated.weather.mode === 'normal' || updated.weather.mode === 'rain') && now - updated.weather.updatedAt >= 20 * MINUTE) {
    updated = { ...updated, weather: { ...updated.weather, updatedAt: now } }
  }
  updated = periodicCamera(updated, now)
  updated = tickFertilization(tickIrrigation(updated, now), now)
  return sensorAlerts(updated, now)
}

export function updateDevice(state: FarmState, id: DeviceId, connection: Connection, now: number, label = state.devices[id].label) {
  const old = state.devices[id]
  let updated = { ...state, devices: { ...state.devices, [id]: { label, connection, lastSeen: connection === 'online' ? now : old.lastSeen } } }
  if (old.connection === connection) return updated
  const key = `device-${id}`
  updated = record(updated, { at: now, type: 'device', value: connection, status: connection, source: 'Simulator', description: `${label} changed connection state.` })
  if (connection === 'online') {
    if (id === 'controller' || sensorIds.some(sensor => SENSORS[sensor].device === id)) {
      updated = { ...updated, lastSensorTick: now - updated.settings.readingInterval * 1000 }
    }
    return resolveCondition(updated, key)
  }
  updated = addAlert(updated, { key, at: now, category: 'Device connection', title: `${label} is ${connection}`, description: 'Review the simulated connection in Devices.', severity: id === 'controller' ? 'critical' : 'warning', route: '/devices' })
  if (id === 'controller' || id === 'pump' || id === 'soil' || id === 'reservoir') updated = stopWatering(updated, now, 'A required simulated connection was lost').state
  if (id === 'controller' || id === 'dispenser' || id === 'soil' || id === 'reservoir') updated = stopFertilizing(updated, now, 'A required simulated connection was lost.').state
  return updated
}

export function simulateSensor(state: FarmState, id: SensorId, mode: 'value' | 'auto' | 'invalid' | 'missing' | 'stale', now: number, value?: number) {
  let updated = state
  if (mode === 'value' || mode === 'invalid' || mode === 'missing') updated = demoSensors.ingest(state, id, mode === 'invalid' ? NaN : mode === 'missing' ? null : value ?? null, now)
  if (mode === 'auto' || mode === 'stale') {
    updated = { ...state, sensors: { ...state.sensors, [id]: mode === 'auto' ? initialReading(id, now) : { ...state.sensors[id], quality: 'stale', at: now - DAY, manual: true } } }
  }
  return sensorAlerts(appendSample(updated, demoSensors.snapshot(updated, now)), now)
}

export function setEmergency(state: FarmState, emergency: boolean, now: number) {
  const updated = record({ ...state, emergency }, { at: now, type: 'system', value: emergency ? 'Emergency stop' : 'Emergency cleared', status: emergency ? 'Stopped' : 'Ready', source: 'Manual control', description: emergency ? 'All simulated actuator runs were cancelled.' : 'Emergency stop cleared.' })
  if (!emergency) return resolveCondition(updated, 'emergency')
  const stopped = stopFertilizing(stopWatering(updated, now, 'Emergency stop').state, now, 'Emergency stop.').state
  return addAlert(stopped, { key: 'emergency', at: now, category: 'System', title: 'Emergency stop activated', description: 'New simulated actuator starts are blocked until this is cleared.', severity: 'critical', route: '/automation' })
}

export function setWeather(state: FarmState, mode: FarmState['weather']['mode'], now: number): FarmState {
  return { ...state, weather: { mode, updatedAt: mode === 'stale' ? now - 3 * HOUR : now }, rainHold: mode === 'rain' ? state.rainHold : false }
}

export function changeSettings(state: FarmState, settings: Settings, now: number) {
  let updated = { ...state, settings }
  if (!settings.demo) updated = stopFertilizing(stopWatering(updated, now, 'Demo Mode paused').state, now, 'Demo Mode paused.').state
  if (!settings.irrigation.enabled && updated.pump?.source === 'automatic') updated = stopWatering(updated, now, 'Automatic irrigation paused').state
  if (!settings.fertilizer.enabled && updated.dispenser?.source === 'automatic') updated = stopFertilizing(updated, now, 'Automatic fertilization paused.').state
  if (state.settings.location !== settings.location) updated = setWeather(updated, updated.weather.mode, now)
  return settings.demo ? sensorAlerts(updated, now) : updated
}

export function runScenario(state: FarmState, scenario: Scenario, now: number) {
  if (!state.settings.demo) return state
  let updated = record(state, { at: now, type: 'system', value: scenario, status: 'Applied', source: 'Simulator', description: 'A demo scenario was applied.' })
  if (scenario === 'normal') {
    updated = stopFertilizing(stopWatering(updated, now, 'Normal demo scenario restored').state, now, 'Normal demo scenario restored.').state
    updated = setWeather(updated, 'normal', now)
    for (const id of deviceIds) updated = updateDevice(updated, id, 'online', now)
    for (const id of sensorIds) updated = simulateSensor(updated, id, 'auto', now)
    for (const key of ['analysis-freshness', 'analysis-disease']) updated = resolveCondition(updated, key)
    if (['freshness', 'disease'].some(kind => updated.analyses.find(result => result.kind === kind)?.attention)) {
      updated = analyze(updated, { source: 'Demo camera', width: 1024, height: 768, bytes: 0 }, now)
    }
    return updated
  }
  if (scenario === 'dry') return simulateSensor(updated, 'moisture', 'value', now, 19)
  if (scenario === 'heat') return simulateSensor(updated, 'temperature', 'value', now, 38)
  if (scenario === 'low') return simulateSensor(updated, 'reservoir', 'value', now, 12)
  if (scenario === 'rain') return setWeather(updated, 'rain', now)
  if (scenario === 'disease') return analyze(updated, { source: 'Demo scenario', width: 1024, height: 768, bytes: 0 }, now, 'possible')
  return updateDevice(updated, scenario === 'controller-off' ? 'controller' : 'camera', 'offline', now)
}

export function setAlertStatus(state: FarmState, id: string | null, acknowledge = false): FarmState {
  return { ...state, alerts: state.alerts.map(alert => id === null || alert.id === id ? { ...alert, read: true, acknowledged: alert.acknowledged || acknowledge } : alert) }
}

export const demoImageInput = { source: 'Demo camera', width: 1024, height: 768, bytes: 0 }
export const scheduleId = () => makeId('schedule', Date.now())
