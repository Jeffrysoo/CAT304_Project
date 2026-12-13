import { DAY, SENSORS } from '../data/farm'
import { sensorIds, type FarmState, type HistoryRecord, type SensorSample } from '../types/farm'
import { dateText, makeId } from '../utils/format'

export function record(state: FarmState, entry: Omit<HistoryRecord, 'id'>) {
  const live = entry.live ?? (!state.settings.demo || entry.source === 'AI model')
  return { ...state, records: [{ ...entry, live, id: makeId(entry.type, entry.at) }, ...state.records].filter(row => row.at >= entry.at - 31 * DAY).slice(0, 1200) }
}

export function appendSample(state: FarmState, sample: SensorSample) {
  const previous = state.samples.at(-1)
  const next = previous?.at === sample.at ? [...state.samples.slice(0, -1), sample] : [...state.samples, sample]
  return { ...state, samples: next.filter(point => point.at >= sample.at - 31 * DAY).slice(-90_000) }
}

export function sensorRecords(samples: SensorSample[]): HistoryRecord[] {
  return samples.flatMap(sample => sensorIds.flatMap(id => {
    const value = sample.values[id]
    return value === undefined ? [] : [{
      id: `${id}-${sample.at}`, at: sample.at, type: id, value, status: 'Recorded',
      source: sample.live ? 'Live sensor' as const : 'Demo sensor' as const, description: `${SENSORS[id].label} (${SENSORS[id].unit})`, live: sample.live,
    }]
  }))
}

const escapeCell = (value: string | number) => {
  const text = String(value)
  const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function makeCsv(records: HistoryRecord[]) {
  return ['Date and time (MYT),Type,Value,Status,Source,Description',
    ...records.map(row => [dateText(row.at), SENSORS[row.type as keyof typeof SENSORS]?.label ?? row.type, row.value, row.status, row.source, row.description].map(escapeCell).join(','))
  ].join('\r\n')
}
