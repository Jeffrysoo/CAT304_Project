import { useEffect, useState } from 'react'
import { SENSORS } from '../data/farm'
import { FARM_ID, getSupabaseClient } from '../services/supabase'
import { withSensorHistoryFallback } from '../services/sensors'
import { sensorIds, type LiveHardwareSnapshot, type SensorSample } from '../types/farm'

type SensorReadings = LiveHardwareSnapshot['sensors']
const EMPTY_SENSORS = { latest: {} as SensorReadings, samples: [] as SensorSample[] }
let channelId = 0

export function mergeSensorSamples(previous: SensorSample[], incoming: SensorSample[], limit = 90_000) {
  const samples = new Map(previous.map(sample => [sample.at, sample]))
  for (const sample of incoming) samples.set(sample.at, sample)
  return [...samples.values()].sort((a, b) => a.at - b.at).slice(-limit)
}

function mergeLatest(previous: SensorReadings, rows: { readings?: unknown }[]) {
  const latest = { ...previous }
  for (const row of rows) {
    if (!row.readings || typeof row.readings !== 'object') continue
    const readings = row.readings as Record<string, { at?: unknown; value?: unknown } | null>
    for (const id of sensorIds) {
      const reading = readings[id]
      if (!reading || typeof reading.at !== 'number' || !Number.isFinite(reading.at)) continue
      if (reading.value !== null && (typeof reading.value !== 'number' || !Number.isFinite(reading.value))) continue
      if (reading.at >= (latest[id]?.at ?? 0)) latest[id] = { at: reading.at, value: reading.value }
    }
  }
  return latest
}

function mapHistory(rows: Record<string, unknown>[]): SensorSample[] {
  return rows.flatMap(row => {
    const at = Date.parse(String(row.recorded_at))
    if (!Number.isFinite(at)) return []
    const values: SensorSample['values'] = {}
    for (const id of sensorIds) {
      const value = row[id]
      const { floor, limit } = SENSORS[id]
      if (typeof value === 'number' && Number.isFinite(value) && value >= floor && value <= limit) values[id] = value
    }
    return [{ at, values, live: true }]
  })
}

export function useCloudSensors() {
  const [data, setData] = useState(EMPTY_SENSORS)

  useEffect(() => {
    // Sensor tables are readable with the publishable key, so every dashboard sees the same data.
    const database = getSupabaseClient()
    if (!database) return
    const controller = new AbortController()
    const apply = (latestRows: { readings?: unknown }[], historyRows: Record<string, unknown>[]) => {
      if (controller.signal.aborted) return
      setData(current => ({
        latest: mergeLatest(current.latest, latestRows),
        samples: mergeSensorSamples(current.samples, mapHistory(historyRows), 500),
      }))
    }
    const load = async () => {
      const [latest, history] = await Promise.all([
        database.from('sensor_latest').select('readings').eq('farm_id', FARM_ID).abortSignal(controller.signal),
        database.from('sensor_readings').select('*').eq('farm_id', FARM_ID).order('recorded_at', { ascending: false }).limit(500).abortSignal(controller.signal),
      ])
      apply(latest.data ?? [], history.data ?? [])
    }
    const filter = `farm_id=eq.${FARM_ID}`
    const channel = database.channel(`harvestguard-sensors-${++channelId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'sensor_readings', filter }, payload => apply([], [payload.new]))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sensor_latest', filter }, payload => apply([payload.new], []))
    channel.subscribe(status => { if (status === 'SUBSCRIBED') void load() })
    void load()

    return () => {
      controller.abort()
      void database.removeChannel(channel)
    }
  }, [])

  return { samples: data.samples, latest: withSensorHistoryFallback(data.latest, data.samples.at(-1)) }
}
