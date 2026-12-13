import { DAY, deviceIds, SENSORS } from '../data/farm'
import { sensorIds, type FarmState, type LiveHardwareEvent, type LiveHardwareSnapshot } from '../types/farm'
import { deviceConnection } from './devices'
import { DISEASE_API_URL } from './diseaseApi'
import { appendSample } from './history'
import { addAlert, resolveCondition, sensorAlerts } from './notifications'
import { getReading } from './sensors'
import { rainExpected, WEATHER_MAX_AGE } from './weather'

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
  try {
    const res = await fetch(`${DISEASE_API_URL}/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function sendEmergencyStop(active: boolean): Promise<boolean> {
  try {
    const res = await fetch(`${DISEASE_API_URL}/emergency`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active }),
    })
    if (res.ok) return true
  } catch {
    // Fall through to individual stop commands if /emergency is unavailable.
  }
  if (!active) return false
  const [pumpOk, dispenserOk] = await Promise.all([
    sendHardwareCommand({ actuator: 'pump', action: 'stop' }),
    sendHardwareCommand({ actuator: 'dispenser', action: 'stop' }),
  ])
  return pumpOk || dispenserOk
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

function syncLiveDeviceAlerts(state: FarmState, now: number): FarmState {
  if (state.settings.demo) return state
  let next = state
  for (const id of deviceIds) {
    const key = `live-device-${id}`
    if (deviceConnection(next, id) === 'online') {
      next = resolveCondition(next, key)
    } else {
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

export function applyLiveHardware(state: FarmState, snapshot: LiveHardwareSnapshot | null, now: number): FarmState {
  if (!snapshot) {
    const base = state.liveHardware == null ? state : { ...state, liveHardware: null }
    return sensorAlerts(syncLiveDeviceAlerts(base, now), now)
  }

  const devices = { ...state.devices }
  for (const id of deviceIds) {
    const seen = snapshot.devices[id]?.last_seen
    if (typeof seen === 'number') {
      devices[id] = { ...devices[id], lastSeen: seen }
    }
  }

  const sensors = { ...state.sensors }
  let sensorUpdated = false
  const controllerOnline = snapshot.devices.controller?.connection === 'online'

  for (const id of sensorIds) {
    const reading = snapshot.sensors[id]
    const deviceOnline = controllerOnline && snapshot.devices[SENSORS[id].device]?.connection === 'online'
    if (!reading || !deviceOnline) continue

    const prev = sensors[id]
    if (prev.at === reading.at && prev.value === reading.value) continue

    const { floor, limit } = SENSORS[id]
    const quality = reading.value === null ? 'missing' : !Number.isFinite(reading.value) || reading.value < floor || reading.value > limit ? 'invalid' : 'good'
    sensors[id] = { value: quality === 'good' ? reading.value : null, at: reading.at, quality, manual: false }
    sensorUpdated = true
  }

  let next: FarmState = { ...state, liveHardware: snapshot, devices, sensors }
  if (sensorUpdated) {
    const values = Object.fromEntries(sensorIds.flatMap(id => {
      const val = getReading(next, id, now)
      return val === null ? [] : [[id, val]]
    }))
    next = appendSample(next, { at: now, values, live: true })
  }
  next = ingestHardwareEvents(next, snapshot.events)
  return sensorAlerts(syncLiveDeviceAlerts(next, now), now)
}
