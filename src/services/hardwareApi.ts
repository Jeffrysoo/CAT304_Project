import { deviceIds, SENSORS } from '../data/farm'
import { sensorIds, type FarmState, type LiveHardwareSnapshot } from '../types/farm'
import { DISEASE_API_URL } from './diseaseApi'
import { appendSample } from './history'
import { getReading } from './sensors'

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

export function applyLiveHardware(state: FarmState, snapshot: LiveHardwareSnapshot | null, now: number): FarmState {
  if (!snapshot) {
    if (state.liveHardware == null) return state
    return { ...state, liveHardware: null }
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
  return next
}
