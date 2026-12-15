import { DAY, MINUTE, SENSORS, TIMEZONE, ranges, type TimeRange } from '../data/farm'
import type { SensorId, Settings } from '../types/farm'

export const titleCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
export const numberText = (value: number, digits = 1) => new Intl.NumberFormat('en-MY', { maximumFractionDigits: digits }).format(value)
export const dateText = (
  at: number | null,
  options: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true },
) =>
  at === null ? '—' : new Intl.DateTimeFormat('en-GB', { ...options, timeZone: options.timeZone ?? TIMEZONE }).format(at)
export const timeText = (at: number | null) => dateText(at, { hour: 'numeric', minute: '2-digit', hour12: true })
export const since = (at: number | null, now: number) => {
  if (at === null) return 'No reading yet'
  const minutes = Math.max(0, Math.floor((now - at) / MINUTE))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} hr ago`
  return dateText(at, { day: '2-digit', month: '2-digit', year: 'numeric' })
}
export const rangeStart = (range: TimeRange, now: number) => {
  const span = ranges.find(item => item.value === range)?.span
  return span === null ? 0 : now - (span ?? DAY)
}
export const axisTime = (at: number, range: TimeRange) => range === 'week' || range === 'month' || range === 'all'
  ? dateText(at, { day: '2-digit', month: '2-digit', year: 'numeric' })
  : timeText(at)
export const sensorValue = (id: SensorId, value: number, units: Settings['units']) => id === 'temperature' && units === 'imperial' ? value * 1.8 + 32 : value
export const sensorUnit = (id: SensorId, units: Settings['units']) => id === 'temperature' && units === 'imperial' ? '°F' : SENSORS[id].unit
export const temperature = (value: number, units: Settings['units']) => `${numberText(sensorValue('temperature', value, units), 0)}${sensorUnit('temperature', units)}`
export const rainfall = (value: number, units: Settings['units']) => units === 'imperial' ? `${numberText(value / 25.4, 2)} in` : `${numberText(value)} mm`
export const wind = (value: number, units: Settings['units']) => units === 'imperial' ? `${numberText(value / 1.609344, 0)} mph` : `${numberText(value)} km/h`
export const localDateTime = (at: number) => new Date(at + 8 * 3_600_000).toISOString().slice(0, 16)
export const fromLocalDateTime = (value: string) => Date.parse(value + '+08:00')
export const localDay = (at: number) => localDateTime(at).slice(0, 10)
export const makeId = (prefix: string, at: number) => `${prefix}-${at}-${globalThis.crypto.randomUUID()}`
