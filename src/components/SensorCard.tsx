import { Droplet, Droplets, FlaskConical, Sun, Thermometer, Waves } from 'lucide-react'
import { Link } from 'react-router-dom'
import { SENSORS } from '../data/farm'
import type { FarmState, SensorId } from '../types/farm'
import { displayedSensorReading, type CloudSensorReadings } from '../services/sensors'
import { dateText, numberText, sensorUnit, sensorValue, since } from '../utils/format'
import { Sparkline } from './charts'
import { sensorStatusLabel, StatusBadge } from './kit'

export const sensorIcons = { moisture: Droplets, temperature: Thermometer, humidity: Droplet, light: Sun, ph: FlaskConical, reservoir: Waves }
export function SensorCard({ id, state, now, cloud }: { id: SensorId; state: FarmState; now: number; cloud: CloudSensorReadings }) {
  const sensor = SENSORS[id]
  const Icon = sensorIcons[id]
  const { status, value, at } = displayedSensorReading(state, id, now, cloud)
  const { min, max } = state.settings.thresholds[id]
  const units = state.settings.units
  const unit = sensorUnit(id, units)
  const trend = state.samples.slice(-15).flatMap(point => point.values[id] ?? [])
  return <article className={`sensor-card sensor-card--${id}`}>
    <div className="sensor-card-top"><span className="sensor-icon" style={{ color: sensor.color, backgroundColor: sensor.color + '1a' }}><Icon size={19} aria-hidden="true" /></span><StatusBadge tone={status}>{sensorStatusLabel[status]}</StatusBadge></div>
    <Link to={`/environment#${id}`} className="sensor-label">{sensor.label}</Link>
    <div className="sensor-card-value"><span>{value === null ? '—' : numberText(sensorValue(id, value, units), id === 'temperature' || id === 'ph' ? 1 : 0)}<small>{unit}</small></span>{value !== null && <Sparkline values={trend} color={sensor.color} />}</div>
    <div className="sensor-card-meta"><span>Target {numberText(sensorValue(id, min, units))}–{numberText(sensorValue(id, max, units))} {unit}</span><span title={at === null ? undefined : dateText(at, { dateStyle: 'medium', timeStyle: 'medium' })}>{since(at, now)}</span></div>
  </article>
}
