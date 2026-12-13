import { MINUTE, SENSORS } from '../data/farm'
import { sensorIds, type FarmState, type LiveHardwareSnapshot, type SensorId, type SensorSample, type SensorStatus } from '../types/farm'
import { clamp } from '../utils/format'
import { deviceConnection } from './devices'

export const CLOUD_SENSOR_STALE_MS = 30_000
export const CLOUD_HISTORY_STALE_MS = 90_000
type CloudSensorReading = { at: number; value: number | null; history?: boolean }
export type CloudSensorReadings = Partial<Record<SensorId, CloudSensorReading>>

export function cloudReadingIsFresh(reading: CloudSensorReading, now: number) {
  return now - reading.at <= (reading.history ? CLOUD_HISTORY_STALE_MS : CLOUD_SENSOR_STALE_MS)
}

export function withSensorHistoryFallback(latest: LiveHardwareSnapshot['sensors'], sample: SensorSample | undefined): CloudSensorReadings {
  if (!sample) return latest
  const readings: CloudSensorReadings = { ...latest }
  for (const id of sensorIds) {
    const value = sample.values[id]
    if (readings[id] === undefined && value !== undefined) readings[id] = { value, at: sample.at, history: true }
  }
  return readings
}

export interface SensorProvider {
  snapshot(state: FarmState, at: number): SensorSample
  ingest(state: FarmState, id: SensorId, value: number | null, at: number): FarmState
}

export function staleAfter(state: FarmState) {
  if (!state.settings.demo && state.liveHardware) return state.liveHardware.heartbeat_timeout_sec * 1000
  return Math.max(2 * MINUTE, 3_000 * state.settings.readingInterval)
}

export function sensorStatus(state: FarmState, id: SensorId, now: number): SensorStatus {
  const reading = state.sensors[id]
  if (deviceConnection(state, 'controller') !== 'online' || deviceConnection(state, SENSORS[id].device) !== 'online') return 'unavailable'
  if (reading.quality === 'invalid') return 'invalid'
  if (reading.at === null || reading.quality === 'missing' || reading.value === null) return 'empty'
  if (reading.quality === 'stale' || now - reading.at > staleAfter(state)) return 'stale'
  return sensorValueStatus(state, id, reading.value)
}

function sensorValueStatus(state: FarmState, id: SensorId, value: number): SensorStatus {
  const threshold = state.settings.thresholds[id]
  if (id === 'reservoir' && value <= state.settings.irrigation.cutoff) return 'critical'
  return value < threshold.min || value > threshold.max ? 'warning' : 'normal'
}

export function displayedSensorReading(state: FarmState, id: SensorId, now: number, cloud: CloudSensorReadings) {
  const local = state.liveHardware?.devices.controller?.connection === 'online' && state.liveHardware.sensors[id]
  const remote = cloud[id]
  if (state.settings.demo || local || !remote) {
    return { value: getReading(state, id, now), at: state.sensors[id].at, status: sensorStatus(state, id, now), cloud: false }
  }

  const { at, value } = remote
  const reading = { at, value: null, cloud: true }
  if (!cloudReadingIsFresh(remote, now)) return { ...reading, status: 'stale' as const }
  if (value === null) return { ...reading, status: 'empty' as const }
  const { floor, limit } = SENSORS[id]
  if (value < floor || value > limit) return { ...reading, status: 'invalid' as const }
  return { ...reading, value, status: sensorValueStatus(state, id, value) }
}

export const validStatus = (status: SensorStatus) => status === 'normal' || status === 'warning' || status === 'critical'
export function getReading(state: FarmState, id: SensorId, now: number) {
  return validStatus(sensorStatus(state, id, now)) ? state.sensors[id].value : null
}

export const demoSensors: SensorProvider = {
  snapshot(state, at) {
    return { at, values: Object.fromEntries(sensorIds.flatMap(id => {
      const value = getReading(state, id, at)
      return value === null ? [] : [[id, value]]
    })) }
  },
  ingest(state, id, value, at) {
    const { floor, limit } = SENSORS[id]
    const quality = value === null ? 'missing' : !Number.isFinite(value) || value < floor || value > limit ? 'invalid' : 'good'
    return { ...state, sensors: { ...state.sensors, [id]: { value: quality === 'good' ? value : null, at, quality, manual: true } } }
  },
}

export function refreshSensors(state: FarmState, now: number) {
  if (now - state.lastSensorTick < state.settings.readingInterval * 1000) return state
  const sensors = { ...state.sensors }
  const devices = { ...state.devices }
  if (devices.controller.connection === 'online') {
    devices.controller = { ...devices.controller, lastSeen: now }
    for (const id of sensorIds) {
      const old = sensors[id]
      const definition = SENSORS[id]
      if (devices[definition.device].connection !== 'online') continue
      devices[definition.device] = { ...devices[definition.device], lastSeen: now }
      if (old.quality === 'stale') continue
      const phase = Math.sin(now / 270_000 + sensorIds.indexOf(id))
      const amplitude = id === 'light' ? 180 : id === 'ph' ? 0.04 : id === 'temperature' ? 0.3 : 1
      const drifting = id === 'reservoir' ? old.value ?? definition.initial
        : id === 'moisture' ? (old.value ?? definition.initial) - 0.08
        : definition.initial + amplitude * phase
      const value = old.manual ? old.value : Number(clamp(drifting, definition.floor, definition.limit).toFixed(id === 'ph' || id === 'moisture' || id === 'temperature' || id === 'reservoir' ? 2 : 0))
      sensors[id] = { ...old, value, at: now }
    }
    for (const id of ['pump', 'dispenser'] as const) {
      if (devices[id].connection === 'online') devices[id] = { ...devices[id], lastSeen: now }
    }
  }
  return { ...state, sensors, devices, lastSensorTick: now }
}
