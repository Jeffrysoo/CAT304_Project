import { useEffect, useState, type FormEvent } from 'react'
import { FlaskConical, Settings2 } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { SensorCard } from '../components/SensorCard'
import { ThresholdEditor } from '../components/ThresholdEditor'
import { SensorChart, useSensorPoints } from '../components/charts'
import { Button, PageHeading, Panel, RangeSelect, sensorStatusLabel, StatusBadge } from '../components/kit'
import { SENSORS, type TimeRange } from '../data/farm'
import { useFarm } from '../hooks/useFarm'
import { deviceConnection } from '../services/devices'
import { simulateSensor } from '../services/farm'
import { displayedSensorReading } from '../services/sensors'
import { sensorIds, type SensorId } from '../types/farm'
import { dateText, numberText, sensorUnit, sensorValue, titleCase } from '../utils/format'

function SensorSimulator({ id }: { id: SensorId }) {
  const { state, change } = useFarm()
  const [mode, setMode] = useState<'value' | 'auto' | 'invalid' | 'missing' | 'stale'>('value')
  const definition = SENSORS[id]
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const value = mode === 'value' ? Number(fields.get('value')) : undefined
    change((farm, at) => simulateSensor(farm, id, mode, at, value), `${definition.label} simulator updated.`)
  }
  return <form className="form-stack" onSubmit={apply}>
    <div className="form-grid"><label>Reading mode<select value={mode} onChange={event => setMode(event.target.value as typeof mode)}><option value="value">Manual reading</option><option value="auto">Automatic readings</option><option value="invalid">Invalid reading</option><option value="missing">Missing reading</option><option value="stale">Stale reading</option></select></label>
    {mode === 'value' && <label>Manual value ({definition.unit})<input type="number" name="value" min={definition.floor} max={definition.limit} step="any" defaultValue={Number((state.sensors[id].value ?? definition.initial).toFixed(1))} required /></label>}</div>
    <Button icon={FlaskConical} variant="primary" type="submit" disabled={!state.settings.demo}>Apply Reading</Button>
    <p className="muted">{state.settings.demo ? 'Switch back to automatic readings to resume normal sensor drift.' : 'Enable Demo Mode in Settings to change readings.'}</p>
  </form>
}

export function Environment() {
  const { state, cloudSensors, now } = useFarm()
  const { hash } = useLocation()
  const anchored = hash.slice(1) as SensorId
  const [sensor, setSensor] = useState<SensorId>(sensorIds.includes(anchored) ? anchored : 'moisture')
  const [range, setRange] = useState<TimeRange>('day')
  useEffect(() => {
    if (!sensorIds.includes(anchored)) return
    setSensor(anchored)
    document.getElementById('sensor-detail')?.scrollIntoView({ block: 'start' })
  }, [anchored])
  const definition = SENSORS[sensor]
  const { units } = state.settings
  const points = useSensorPoints(state.samples, sensor, range, now, units)
  const valid = points.flatMap(point => point.value === null ? [] : [point.value])
  const unit = sensorUnit(sensor, units)
  const { value: latest, status, at, cloud } = displayedSensorReading(state, sensor, now, cloudSensors.latest)
  const format = (value: number | null) => value === null ? '—' : `${numberText(value, 2)} ${unit}`
  const metrics = [
    ['Current', format(latest === null ? null : sensorValue(sensor, latest, units))],
    ['Minimum', format(valid.length ? valid.reduce((min, value) => Math.min(min, value)) : null)],
    ['Maximum', format(valid.length ? valid.reduce((max, value) => Math.max(max, value)) : null)],
    ['Average', format(valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null)],
  ]
  const target = state.settings.thresholds[sensor]
  const connection = deviceConnection(state, definition.device)
  return <>
    <PageHeading title="Environment" description="Monitor growing conditions and adjust your target sensor ranges." />
    <div className="sensor-grid">{sensorIds.map(id => <SensorCard key={id} id={id} state={state} now={now} cloud={cloudSensors.latest} />)}</div>
    <div id="sensor-detail" className="section-block scroll-target">
      <Panel title={definition.label + ' Trends'} subtitle="Choose a sensor and time range to explore individual readings." action={<RangeSelect value={range} onChange={setRange} />}>
        <div className="filter-tabs" role="group" aria-label="Sensor chart">{sensorIds.map(id => <Button key={id} variant={sensor === id ? 'primary' : 'secondary'} aria-pressed={sensor === id} onClick={() => setSensor(id)}>{SENSORS[id].label}</Button>)}</div>
        <dl className="stat-grid">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <SensorChart id={sensor} data={points} range={range} units={units} />
        <div className="reading-meta"><StatusBadge tone={status}>{sensorStatusLabel[status]}</StatusBadge><span>{cloud ? 'Source Supabase' : `Connection ${titleCase(connection)}`}</span><span>Last reading {dateText(at, { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true })}</span><span>Target {format(sensorValue(sensor, target.min, units))}–{format(sensorValue(sensor, target.max, units))}</span></div>
      </Panel>
      <div className={state.settings.demo ? 'grid-two section-block' : 'section-block'}>
        {state.settings.demo && <Panel title="Sensor Simulator" subtitle={definition.label} action={<span className="soft-icon"><FlaskConical size={18} /></span>}><SensorSimulator key={sensor} id={sensor} /></Panel>}
        <Panel title="Target Range" subtitle="Set target thresholds in the sensor’s base unit." action={<span className="soft-icon"><Settings2 size={18} /></span>}><ThresholdEditor key={sensor} ids={[sensor]} /></Panel>
      </div>
    </div>
  </>
}
