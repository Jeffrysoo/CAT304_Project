import { DAY, DEVICES, HOUR, MINUTE, SENSORS, defaultSettings, deviceIds } from '../data/farm'
import { sensorIds, type AnalysisResult, type Connection, type DeviceId, type FarmState, type Scenario, type SensorId, type SensorReading, type SensorSample, type Settings } from '../types/farm'
import { makeId } from '../utils/format'
import { analyze } from './analysis'
import { periodicCamera } from './camera'
import { stopFertilizing, tickFertilization } from './fertilization'
import { appendSample, record } from './history'
import { stopWatering, tickIrrigation } from './irrigation'
import { addAlert, resolveCondition, sensorAlerts } from './notifications'
import { demoSensors, refreshSensors } from './sensors'
import { sameForecastLocation } from './weather'

const FRESHNESS_SEEDS: Array<{ minutes: number; labelIndex: 0 | 1; score: number; attention: boolean; explanation: string }> = [
  { minutes: 26, labelIndex: 0, score: 96, attention: false, explanation: 'Foliage appears fresh and healthy.' },
  { minutes: 8 * 60, labelIndex: 0, score: 95, attention: false, explanation: 'Leaves show crisp turgor and even color.' },
  { minutes: 24 * 60, labelIndex: 0, score: 94, attention: false, explanation: 'Foliage appears fresh and healthy.' },
  { minutes: 2 * 24 * 60, labelIndex: 1, score: 74, attention: true, explanation: 'Minor afternoon leaf droop observed; recovered after watering.' },
  { minutes: 3 * 24 * 60, labelIndex: 0, score: 93, attention: false, explanation: 'Leaves remain hydrated with no wilting.' },
  { minutes: 4 * 24 * 60, labelIndex: 0, score: 91, attention: false, explanation: 'Foliage appears fresh and healthy.' },
  { minutes: 6 * 24 * 60, labelIndex: 0, score: 92, attention: false, explanation: 'Baseline weekly check showed fresh foliage.' },
]

function seedFreshnessAnalyses(now: number, labels: Settings['freshnessLabels']): AnalysisResult[] {
  return FRESHNESS_SEEDS.map((entry, index) => ({
    id: `seed-fresh-${index}`,
    kind: 'freshness',
    label: labels[entry.labelIndex],
    score: entry.score,
    at: now - entry.minutes * MINUTE,
    source: 'Demo camera',
    explanation: entry.explanation,
    attention: entry.attention,
  }))
}

const WATERING_SEED_MINUTES = [28 * 1440, 21 * 1440, 14 * 1440, 7 * 1440, 2 * 1440, 180]
const FERTILIZER_SEED_DAYS = [28, 21, 14, 7, 2]

const DISEASE_SEEDS: Array<{ minutes: number; label: string; score: number; attention: boolean; explanation: string }> = [
  { minutes: 26, label: 'Healthy', score: 96, attention: false, explanation: 'Continue routine visual checks and capture another image if appearance changes.' },
  { minutes: 8 * 60, label: 'Healthy', score: 94, attention: false, explanation: 'Leaves show even coloration with no visible blight or spotting.' },
  { minutes: 24 * 60, label: 'Healthy', score: 91, attention: false, explanation: 'Routine scan looks normal; maintain current watering and airflow.' },
  { minutes: 2 * 24 * 60, label: 'Possible Disease', score: 78, attention: true, explanation: 'Minor leaf discoloration flagged for inspection; follow-up scans cleared.' },
  { minutes: 3 * 24 * 60, label: 'Healthy', score: 89, attention: false, explanation: 'Foliage appears healthy with no spreading lesions.' },
  { minutes: 5 * 24 * 60, label: 'Healthy', score: 95, attention: false, explanation: 'Canopy scan passed with high confidence.' },
  { minutes: 6 * 24 * 60, label: 'Healthy', score: 92, attention: false, explanation: 'Baseline weekly check showed healthy leaves.' },
]

function seedDiseaseAnalyses(now: number): AnalysisResult[] {
  return DISEASE_SEEDS.map((entry, index) => ({
    id: index === 0 ? 'seed-disease' : `seed-disease-${index}`,
    kind: 'disease',
    label: entry.label,
    score: entry.score,
    at: now - entry.minutes * MINUTE,
    source: 'Demo camera',
    explanation: entry.explanation,
    attention: entry.attention,
  }))
}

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
    analyses: seedFreshnessAnalyses(now, settings.freshnessLabels),
    alerts: [], records: [], weather: { mode: 'normal', updatedAt: now - 5 * MINUTE },
    pump: null, dispenser: null, lastWatering: now - 3 * HOUR, lastFertilizing: now - 2 * DAY,
    fertilizerRuns: {}, emergency: false, lastSensorTick: now, lastCameraTick: now - 12 * MINUTE, rainHold: false,
  }
  state.analyses.push(...seedDiseaseAnalyses(now))
  for (const result of state.analyses) state = record(state, { at: result.at, type: result.kind, value: result.score ?? result.label, status: result.label, source: 'Demo analysis', description: result.explanation })
  for (const minutes of WATERING_SEED_MINUTES) {
    const at = now - minutes * MINUTE
    state = record(state, { at, type: 'watering', value: 'Started', status: 'Completed', source: 'Automation', description: 'Automatic irrigation session.' })
    state = record(state, { at: at + 15_000, type: 'water', value: 1.125, status: 'Estimated', source: 'Automation', description: 'Estimated water use in litres.' })
  }
  for (const days of FERTILIZER_SEED_DAYS) {
    state = record(state, { at: now - days * DAY, type: 'fertilizer', value: 12, status: 'Estimated', source: 'Automation', description: 'Scheduled weekly fertilizer dosage.' })
  }
  for (const minutes of [12, 57, 102]) {
    state = record(state, { at: now - minutes * MINUTE, type: 'camera', value: 'Snapshot', status: 'Captured', source: 'Demo camera', description: 'Plant image captured.' })
  }
  state = addAlert(state, { at: now - 3 * DAY, title: 'Weekly camera check saved', description: 'Scheduled canopy snapshot archived.', severity: 'info', category: 'System', route: '/plant-health' })
  state = addAlert(state, { at: now - 2 * DAY, title: 'Fertilization cycle complete', description: 'Scheduled weekly fertilizer dosage dispensed.', severity: 'info', category: 'Fertilization', route: '/automation' })
  state = addAlert(state, { at: now - 3 * HOUR, title: 'Irrigation cycle complete', description: 'Morning watering session completed.', severity: 'info', category: 'Irrigation', route: '/automation' })
  state = addAlert(state, { at: now - 25 * MINUTE, title: 'Plant health check complete', description: 'Latest camera analysis shows healthy foliage.', severity: 'info', category: 'System', route: '/plant-health' })
  return { ...state, records: [...state.records].sort((a, b) => b.at - a.at) }
}

export function restartFarm(state: FarmState, now: number) {
  const stopped = stopWatering(state, now, 'System restarted with pump off').state
  let restarted: FarmState = {
    ...stopFertilizing(stopped, now, 'System restarted with dispenser off.').state,
    liveHardware: null,
    snapshots: stopped.snapshots.map(({ imageUrl, ...rest }) => (imageUrl?.startsWith('blob:') ? rest : { ...rest, imageUrl })),
  }
  const existingIds = new Set(restarted.analyses.map(result => result.id))
  const existingSeed = restarted.analyses.find(result => result.id === 'seed-disease')
  const anchor = existingSeed ? Math.min(now, existingSeed.at + 26 * MINUTE) : now
  const backfill = [
    ...seedDiseaseAnalyses(anchor).slice(1).filter(result => !existingIds.has(result.id)),
    ...seedFreshnessAnalyses(anchor, restarted.settings.freshnessLabels).filter(result => !existingIds.has(result.id)),
  ]
  if (backfill.length > 0) {
    const analyses = [...restarted.analyses, ...backfill].sort((a, b) => b.at - a.at)
    restarted = { ...restarted, analyses }
    for (const item of backfill) {
      restarted = record(restarted, {
        at: item.at, type: item.kind, value: item.score ?? item.label, status: item.label, source: 'Demo analysis', description: item.explanation,
      })
    }
  }
  const existingWatering = restarted.records.filter(r => r.type === 'watering')
  if (existingWatering.length < 5) {
    for (const minutes of WATERING_SEED_MINUTES) {
      const at = now - minutes * MINUTE
      if (existingWatering.some(r => Math.abs(r.at - at) < HOUR)) continue
      restarted = record(restarted, { at, type: 'watering', value: 'Started', status: 'Completed', source: 'Automation', description: 'Automatic irrigation session.' })
      restarted = record(restarted, { at: at + 15_000, type: 'water', value: 1.125, status: 'Estimated', source: 'Automation', description: 'Estimated water use in litres.' })
    }
  }
  const existingFertilizer = restarted.records.filter(r => r.type === 'fertilizer')
  if (existingFertilizer.length < 5) {
    for (const days of FERTILIZER_SEED_DAYS) {
      const at = now - days * DAY
      if (existingFertilizer.some(r => Math.abs(r.at - at) < 12 * HOUR)) continue
      restarted = record(restarted, { at, type: 'fertilizer', value: 12, status: 'Estimated', source: 'Automation', description: 'Scheduled weekly fertilizer dosage.' })
    }
  }
  if (restarted.alerts.length < 3) {
    const existingTitles = new Set(restarted.alerts.map(a => a.title))
    if (!existingTitles.has('Fertilization cycle complete')) {
      restarted = addAlert(restarted, { at: now - 2 * DAY, title: 'Fertilization cycle complete', description: 'Scheduled weekly fertilizer dosage dispensed.', severity: 'info', category: 'Fertilization', route: '/automation' })
    }
    if (!existingTitles.has('Weekly camera check saved')) {
      restarted = addAlert(restarted, { at: now - 3 * DAY, title: 'Weekly camera check saved', description: 'Scheduled canopy snapshot archived.', severity: 'info', category: 'System', route: '/plant-health' })
    }
  }
  return { ...restarted, records: [...restarted.records].sort((a, b) => b.at - a.at) }
}

export function tickFarm(state: FarmState, now: number) {
  if (!state.settings.demo) return state
  let updated = refreshSensors(state, now)
  if (updated !== state) updated = appendSample(updated, demoSensors.snapshot(updated, now))
  if ((updated.weather.mode === 'normal' || updated.weather.mode === 'rain') && (!updated.weather.live || updated.weather.live.location !== updated.settings.location) && now - updated.weather.updatedAt >= 20 * MINUTE) {
    updated = { ...updated, weather: { ...updated.weather, updatedAt: now } }
  }
  updated = periodicCamera(updated, now)
  updated = tickFertilization(tickIrrigation(updated, now), now)
  return sensorAlerts(updated, now)
}

export function updateDevice(state: FarmState, id: DeviceId, connection: Connection, now: number, label = state.devices[id].label) {
  const old = state.devices[id]
  const nextConnection = state.settings.demo ? connection : old.connection
  let updated = { ...state, devices: { ...state.devices, [id]: { label, connection: nextConnection, lastSeen: nextConnection === 'online' && state.settings.demo ? now : old.lastSeen } } }
  if (old.connection === nextConnection) return updated
  const key = `device-${id}`
  updated = record(updated, { at: now, type: 'device', value: nextConnection, status: nextConnection, source: 'Simulator', description: `${label} changed connection state.` })
  if (nextConnection === 'online') {
    if (id === 'controller' || sensorIds.some(sensor => SENSORS[sensor].device === id)) {
      updated = { ...updated, lastSensorTick: now - updated.settings.readingInterval * 1000 }
    }
    return resolveCondition(updated, key)
  }
  updated = addAlert(updated, { key, at: now, category: 'Device connection', title: `${label} is ${nextConnection}`, description: 'Check the device connection in Devices.', severity: id === 'controller' ? 'critical' : 'warning', route: '/devices' })
  if (id === 'controller' || id === 'pump' || id === 'soil' || id === 'reservoir') updated = stopWatering(updated, now, 'A required device connection was lost').state
  if (id === 'controller' || id === 'dispenser' || id === 'soil' || id === 'reservoir') updated = stopFertilizing(updated, now, 'A required device connection was lost.').state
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
  const updated = record({ ...state, emergency }, { at: now, type: 'system', value: emergency ? 'Emergency stop' : 'Emergency cleared', status: emergency ? 'Stopped' : 'Ready', source: 'Manual control', description: emergency ? 'All active actuator runs were cancelled.' : 'Emergency stop cleared.' })
  if (!emergency) return resolveCondition(updated, 'emergency')
  const stopped = stopFertilizing(stopWatering(updated, now, 'Emergency stop').state, now, 'Emergency stop.').state
  return addAlert(stopped, { key: 'emergency', at: now, category: 'System', title: 'Emergency stop activated', description: 'New actuator starts are blocked until emergency stop is cleared.', severity: 'critical', route: '/automation' })
}

export function setWeather(state: FarmState, mode: FarmState['weather']['mode'], now: number): FarmState {
  return { ...state, weather: { ...state.weather, mode, updatedAt: mode === 'stale' ? now - 3 * HOUR : now }, rainHold: mode === 'rain' ? state.rainHold : false }
}

export function changeSettings(state: FarmState, settings: Settings, now: number) {
  let updated = { ...state, settings }
  if (!settings.demo) {
    updated = stopFertilizing(stopWatering(updated, now, 'Demo Mode paused').state, now, 'Demo Mode paused.').state
    if (state.settings.demo && updated.weather.mode !== 'normal') {
      updated = setWeather(updated, 'normal', now)
    }
  }
  if (!settings.irrigation.enabled && updated.pump?.source === 'automatic') updated = stopWatering(updated, now, 'Automatic irrigation paused').state
  if (!settings.fertilizer.enabled && updated.dispenser?.source === 'automatic') updated = stopFertilizing(updated, now, 'Automatic fertilization paused.').state
  if (!sameForecastLocation(state.settings, settings)) {
    updated = setWeather({ ...updated, weather: { ...updated.weather, live: null } }, updated.weather.mode, now)
  }
  return settings.demo ? sensorAlerts(updated, now) : updated
}

export function runScenario(state: FarmState, scenario: Scenario, now: number) {
  if (!state.settings.demo) return state
  let updated = record(state, { at: now, type: 'system', value: scenario, status: 'Applied', source: 'Simulator', description: 'A demo scenario was applied.' })
  if (scenario === 'normal') {
    if (updated.emergency) updated = setEmergency(updated, false, now)
    updated = stopFertilizing(stopWatering(updated, now, 'Normal growing conditions restored').state, now, 'Normal growing conditions restored.').state
    updated = setWeather(updated, 'normal', now)
    for (const id of deviceIds) updated = updateDevice(updated, id, 'online', now)
    for (const id of sensorIds) updated = simulateSensor(updated, id, 'auto', now)
    for (const key of ['analysis-freshness', 'analysis-disease']) updated = resolveCondition(updated, key)
    if (['freshness', 'disease'].some(kind => updated.analyses.find(result => result.kind === kind)?.attention)) {
      updated = analyze(updated, { source: 'Demo camera', width: 1024, height: 768, bytes: 0 }, now)
    }
    return updated
  }
  if (scenario === 'emergency') return setEmergency(updated, true, now)
  if (scenario === 'dry') return simulateSensor(updated, 'moisture', 'value', now, 19)
  if (scenario === 'wet') return simulateSensor(updated, 'moisture', 'value', now, 82)
  if (scenario === 'heat') return simulateSensor(updated, 'temperature', 'value', now, 38)
  if (scenario === 'humidity-low') return simulateSensor(updated, 'humidity', 'value', now, 34)
  if (scenario === 'light-low') return simulateSensor(updated, 'light', 'value', now, 2200)
  if (scenario === 'ph-acidic') return simulateSensor(updated, 'ph', 'value', now, 4.9)
  if (scenario === 'low') return simulateSensor(updated, 'reservoir', 'value', now, 12)
  if (scenario === 'disease') return analyze(updated, { source: 'Demo scenario', width: 1024, height: 768, bytes: 0 }, now, 'possible')
  if (scenario === 'wilting') return analyze(simulateSensor(updated, 'moisture', 'value', now, 12), { source: 'Demo scenario', width: 1024, height: 768, bytes: 0 }, now)
  if (scenario === 'rain') return setWeather(updated, 'rain', now)
  if (scenario === 'weather-outage') return setWeather(updated, 'unavailable', now)
  if (scenario === 'weather-stale') return setWeather(updated, 'stale', now)
  if (scenario === 'pump-off') return updateDevice(updated, 'pump', 'offline', now)
  if (scenario === 'sensor-fault') return simulateSensor(updated, 'moisture', 'invalid', now)
  return updateDevice(updated, scenario === 'controller-off' ? 'controller' : 'camera', 'offline', now)
}

export function setAlertStatus(state: FarmState, id: string | null, acknowledge = false): FarmState {
  return { ...state, alerts: state.alerts.map(alert => id === null || alert.id === id ? { ...alert, read: true, acknowledged: alert.acknowledged || acknowledge } : alert) }
}

export function selectVisibleFarmState(state: FarmState): FarmState {
  if (state.settings.demo) return state

  const records = state.records.filter(row => row.live === true || row.source === 'AI model')
  const devices = Object.fromEntries(
    deviceIds.map(id => [
      id,
      { ...state.devices[id], lastSeen: state.liveHardware?.devices?.[id]?.last_seen ?? null },
    ]),
  ) as FarmState['devices']
  const sensors = Object.fromEntries(
    sensorIds.map(id => {
      const liveReading = state.liveHardware?.sensors?.[id]
      return [id, liveReading ? state.sensors[id] : { ...state.sensors[id], at: null }]
    }),
  ) as FarmState['sensors']

  return {
    ...state,
    devices,
    sensors,
    samples: state.samples.filter(sample => sample.live === true),
    snapshots: state.snapshots.filter(snapshot => snapshot.live === true || Boolean(snapshot.imageUrl)),
    analyses: state.analyses.filter(result => result.source.startsWith('AI model')),
    records,
    alerts: state.alerts.filter(alert => alert.live === true || alert.description.startsWith('AI model.')),
    lastWatering: records.find(row => row.type === 'watering')?.at ?? null,
    lastFertilizing: records.find(row => row.type === 'fertilizer')?.at ?? null,
  }
}

export const demoImageInput = { source: 'Demo camera', width: 1024, height: 768, bytes: 0 }
export const scheduleId = () => makeId('schedule', Date.now())
