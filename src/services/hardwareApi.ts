import { DAY, deviceIds, SENSORS } from '../data/farm'
import { sensorIds, type FarmState, type LiveHardwareEvent, type LiveHardwareSnapshot, type SensorId, type SensorSample, type SensorStatus } from '../types/farm'
import { deviceConnection } from './devices'
import { DISEASE_API_URL } from './diseaseApi'
import { appendSample } from './history'
import { addAlert, resolveCondition, sensorAlerts } from './notifications'
import { getReading, sensorStatus } from './sensors'
import { enqueueRemoteCommandToSupabase, isSupabaseConfigured, type RemoteCommand } from './supabase'
import { rainExpected, WEATHER_MAX_AGE } from './weather'

let localGatewayConnected = false

export function setLocalGatewayConnected(online: boolean): void {
  localGatewayConnected = online
}

export function isLocalGatewayConnected(): boolean {
  return localGatewayConnected
}

export function hasOnlineLiveDevice(snapshot: LiveHardwareSnapshot | null): boolean {
  if (!snapshot?.devices) return false
  return Object.values(snapshot.devices).some(dev => dev?.connection === 'online')
}

export function isFreshLiveSnapshot(snapshot: LiveHardwareSnapshot | null, now: number, minTimeoutMs = 0): boolean {
  if (!snapshot) return false
  const timeoutMs = Math.max((snapshot.heartbeat_timeout_sec || 30) * 1000, minTimeoutMs)
  return now - snapshot.timestamp <= timeoutMs
}

export function snapshotFromSensorSample(sample: SensorSample, existing?: LiveHardwareSnapshot | null): LiveHardwareSnapshot {
  const devices: LiveHardwareSnapshot['devices'] = { ...(existing?.devices ?? {}) }
  const sensors: LiveHardwareSnapshot['sensors'] = { ...(existing?.sensors ?? {}) }
  let hasReading = false

  for (const id of sensorIds) {
    const val = sample.values[id]
    if (typeof val === 'number') {
      sensors[id] = { value: val, at: sample.at }
      devices[SENSORS[id].device] = { connection: 'online', last_seen: sample.at }
      hasReading = true
    }
  }
  if (hasReading) {
    devices.controller = { connection: 'online', last_seen: sample.at }
  }

  return {
    timestamp: Math.max(sample.at, existing?.timestamp ?? 0),
    heartbeat_timeout_sec: Math.max(existing?.heartbeat_timeout_sec ?? 30, 90),
    devices,
    sensors,
    actuators: { ...(existing?.actuators ?? {}) },
  }
}

export async function fetchHardwareTelemetry(signal?: AbortSignal): Promise<LiveHardwareSnapshot> {
  const res = await fetch(`${DISEASE_API_URL}/telemetry`, { signal })
  if (!res.ok) {
    throw new Error(`Telemetry API error (${res.status})`)
  }
  return (await res.json()) as LiveHardwareSnapshot
}

export async function sendHardwareCommand(command: {
  actuator: 'pump' | 'dispenser'
  action: 'start' | 'stop'
  duration_sec?: number
  dosage_ml?: number
}): Promise<boolean> {
  if (!localGatewayConnected && isSupabaseConfigured()) {
    return enqueueRemoteCommandToSupabase({
      commandType: 'actuator',
      actuator: command.actuator,
      action: command.action,
      durationSec: command.duration_sec,
      dosageMl: command.dosage_ml,
    })
  }
  try {
    const res = await fetch(`${DISEASE_API_URL}/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    })
    if (res.ok) return true
  } catch {
    // Fall back to Supabase remote command queue when local gateway is unreachable.
  }
  if (isSupabaseConfigured()) {
    return enqueueRemoteCommandToSupabase({
      commandType: 'actuator',
      actuator: command.actuator,
      action: command.action,
      durationSec: command.duration_sec,
      dosageMl: command.dosage_ml,
    })
  }
  return false
}

export async function sendEmergencyStop(active: boolean): Promise<boolean> {
  if (!localGatewayConnected && isSupabaseConfigured()) {
    return enqueueRemoteCommandToSupabase({
      commandType: 'emergency',
      emergencyActive: active,
    })
  }
  try {
    const res = await fetch(`${DISEASE_API_URL}/emergency`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active }),
    })
    if (res.ok) return true
  } catch {
    // Fall through to individual stop commands or Supabase queue if /emergency is unavailable.
  }
  if (isSupabaseConfigured()) {
    const queued = await enqueueRemoteCommandToSupabase({
      commandType: 'emergency',
      emergencyActive: active,
    })
    if (queued) return true
  }
  if (!active) return false
  const [pumpOk, dispenserOk] = await Promise.all([
    sendHardwareCommand({ actuator: 'pump', action: 'stop' }),
    sendHardwareCommand({ actuator: 'dispenser', action: 'stop' }),
  ])
  return pumpOk || dispenserOk
}

export async function forwardRemoteCommandToLocalGateway(cmd: RemoteCommand): Promise<boolean> {
  try {
    if (cmd.commandType === 'emergency') {
      const res = await fetch(`${DISEASE_API_URL}/emergency`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: Boolean(cmd.emergencyActive) }),
      })
      return res.ok
    }
    if (cmd.actuator && cmd.action) {
      const res = await fetch(`${DISEASE_API_URL}/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actuator: cmd.actuator,
          action: cmd.action,
          duration_sec: cmd.durationSec,
          dosage_ml: cmd.dosageMl,
        }),
      })
      return res.ok
    }
    return false
  } catch {
    return false
  }
}

export function buildHardwareConfig(state: FarmState) {
  const { irrigation, fertilizer, thresholds, cameraInterval, readingInterval, location } = state.settings
  const live = state.weather.live
  const hasWeather = Boolean(live && live.location === location)
  const next3h = hasWeather && live ? live.hourly.slice(0, 3) : []
  const next3hMaxRainChance = next3h.reduce((max, h) => Math.max(max, h.rainChance), 0)
  const next3hRainfallMm = Number(next3h.reduce((sum, h) => sum + h.rainfall, 0).toFixed(2))

  return {
    irrigation: {
      enabled: irrigation.enabled,
      trigger: irrigation.trigger,
      target: irrigation.target,
      runtime: irrigation.runtime,
      cooldown: irrigation.cooldown,
      cutoff: irrigation.cutoff,
      weather_aware: irrigation.weatherAware,
      fallback: irrigation.fallback,
    },
    fertilizer: {
      enabled: fertilizer.enabled,
      dosage: fertilizer.dosage,
      schedules: fertilizer.schedules.map(s => ({ id: s.id, start: s.start, every_days: s.everyDays })),
    },
    thresholds,
    camera_interval: cameraInterval,
    reading_interval: readingInterval,
    weather: hasWeather && live
      ? {
          available: true,
          location: live.location,
          updated_at: live.updatedAt,
          max_age_ms: WEATHER_MAX_AGE,
          rain_chance: live.rainChance,
          rainfall_mm: live.rainfall,
          next_3h_max_rain_chance: next3hMaxRainChance,
          next_3h_rainfall_mm: next3hRainfallMm,
          rain_expected: rainExpected(live),
          hourly: live.hourly.slice(0, 8).map(h => ({ at: h.at, rain_chance: h.rainChance, rainfall_mm: h.rainfall })),
          daily: live.daily.slice(0, 7).map(d => ({ at: d.at, rain_chance: d.rainChance, rainfall_mm: d.rainfall })),
        }
      : {
          available: false,
          max_age_ms: WEATHER_MAX_AGE,
          rain_expected: false,
          hourly: [],
          daily: [],
        },
  }
}

export async function syncHardwareConfig(state: FarmState): Promise<boolean> {
  try {
    const res = await fetch(`${DISEASE_API_URL}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildHardwareConfig(state)),
    })
    return res.ok
  } catch {
    return false
  }
}

function ingestHardwareEvents(state: FarmState, events: LiveHardwareEvent[] | undefined): FarmState {
  if (state.settings.demo || !events || events.length === 0) return state
  let next = state
  for (const event of events) {
    const recordId = `hw-event-${event.id}`
    if (next.records.some(r => r.id === recordId)) continue

    const value = event.value ?? (event.type === 'rain-skip' ? 'Skipped' : 'Completed')
    const status = event.status ?? (event.type === 'rain-skip' ? 'Postponed' : 'Completed')
    next = {
      ...next,
      records: [
        {
          id: recordId,
          at: event.at,
          type: event.type,
          value,
          status,
          source: 'Automation' as const,
          description: event.description,
          live: true,
        },
        ...next.records,
      ]
        .filter(row => row.at >= event.at - 31 * DAY)
        .slice(0, 1200),
    }

    if (event.type === 'rain-skip') {
      next = addAlert(next, {
        key: recordId,
        category: 'Irrigation',
        title: event.title ?? 'Watering postponed for rain',
        description: event.description,
        severity: 'info',
        at: event.at,
        route: '/weather',
        live: true,
      })
    } else if (event.type === 'watering' && status !== 'Running') {
      next = addAlert(next, {
        key: recordId,
        category: 'Irrigation',
        title: event.title ?? 'Watering session ended',
        description: event.description,
        severity: 'info',
        at: event.at,
        route: '/automation',
        live: true,
      })
    } else if (event.type === 'fertilizer') {
      next = addAlert(next, {
        key: recordId,
        category: 'Fertilization',
        title: event.title ?? 'Fertilizer cycle ended',
        description: event.description,
        severity: 'info',
        at: event.at,
        route: '/automation',
        live: true,
      })
    }
  }
  return next
}

function syncLiveDeviceAlerts(prevState: FarmState, nextState: FarmState, now: number): FarmState {
  if (nextState.settings.demo) return nextState
  let next = nextState
  for (const id of deviceIds) {
    const key = `live-device-${id}`
    const prevConn = deviceConnection(prevState, id)
    const nextConn = deviceConnection(next, id)
    if (nextConn === 'online') {
      next = resolveCondition(next, key)
    } else if (prevConn === 'online') {
      next = addAlert(next, {
        key,
        at: now,
        category: 'Device connection',
        title: `${next.devices[id].label} is offline`,
        description: 'Check the device connection in Devices.',
        severity: id === 'controller' ? 'critical' : 'warning',
        route: '/devices',
        live: true,
      })
    }
  }
  return next
}

export function mergeDeviceLastSeen(devices: FarmState['devices'], snapshot: LiveHardwareSnapshot | null): FarmState['devices'] {
  const devicesMap = snapshot?.devices
  if (!devicesMap) return devices
  let changed = false
  const next = { ...devices }
  for (const id of deviceIds) {
    const seen = devicesMap[id]?.last_seen
    if (typeof seen === 'number' && seen > (next[id].liveLastSeen ?? 0)) {
      next[id] = { ...next[id], lastSeen: seen, liveLastSeen: seen }
      changed = true
    }
  }
  return changed ? next : devices
}

export function applyLiveHardware(
  state: FarmState,
  snapshot: LiveHardwareSnapshot | null,
  now: number,
  appendToSamples = true,
  generateAlerts = true,
): FarmState {
  const previousStatuses: Partial<Record<SensorId, SensorStatus>> = {}
  for (const id of sensorIds) {
    previousStatuses[id] = sensorStatus(state, id, now)
  }

  if (!snapshot) {
    const base = state.liveHardware == null ? state : { ...state, liveHardware: null }
    return generateAlerts ? sensorAlerts(syncLiveDeviceAlerts(state, base, now), now, previousStatuses) : base
  }

  const devicesMap = snapshot.devices ?? {}
  const sensorsMap = snapshot.sensors ?? {}
  const normalizedSnapshot: LiveHardwareSnapshot = {
    ...snapshot,
    devices: devicesMap,
    sensors: sensorsMap,
    actuators: snapshot.actuators ?? {},
  }

  const devices = mergeDeviceLastSeen(state.devices, normalizedSnapshot)

  const sensors = { ...state.sensors }
  let sensorUpdated = false
  const controllerOnline = devicesMap.controller?.connection === 'online'

  for (const id of sensorIds) {
    const reading = sensorsMap[id]
    const deviceOnline = controllerOnline && devicesMap[SENSORS[id].device]?.connection === 'online'
    if (!reading || !deviceOnline) continue

    const prev = sensors[id]
    if (prev.at === reading.at && prev.value === reading.value) continue

    const { floor, limit } = SENSORS[id]
    const quality = reading.value === null ? 'missing' : !Number.isFinite(reading.value) || reading.value < floor || reading.value > limit ? 'invalid' : 'good'
    sensors[id] = { value: quality === 'good' ? reading.value : null, at: reading.at, quality, manual: false }
    sensorUpdated = true
  }

  let next: FarmState = { ...state, liveHardware: normalizedSnapshot, devices, sensors }
  if (sensorUpdated && appendToSamples) {
    const values = Object.fromEntries(sensorIds.flatMap(id => {
      const val = getReading(next, id, now)
      return val === null ? [] : [[id, val]]
    }))
    next = appendSample(next, { at: now, values, live: true })
  }
  if (!generateAlerts) return next
  next = ingestHardwareEvents(next, snapshot.events)
  return sensorAlerts(syncLiveDeviceAlerts(state, next, now), now, previousStatuses)
}
