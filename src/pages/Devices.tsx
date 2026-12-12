import { useState, type FormEvent } from 'react'
import { Camera, Cpu, Droplet, RadioTower, Settings2, Waves, Wifi } from 'lucide-react'
import { Button, PageHeading, Panel, StatusBadge } from '../components/kit'
import { DEVICES, deviceIds, SENSORS } from '../data/farm'
import { useFarm } from '../hooks/useFarm'
import { deviceConnection } from '../services/devices'
import { updateDevice } from '../services/farm'
import { actuatorState } from '../services/safety'
import { getReading } from '../services/sensors'
import { sensorIds, type Connection, type DeviceId } from '../types/farm'
import { dateText, numberText, sensorUnit, sensorValue, titleCase } from '../utils/format'

const icons = { Controller: Cpu, Camera, Sensor: RadioTower, Actuator: Droplet }

function DeviceCard({ id }: { id: DeviceId }) {
  const { state, now, change, notify } = useFarm()
  const [editing, setEditing] = useState(false)
  const device = state.devices[id]
  const definition = DEVICES[id]
  const connection = deviceConnection(state, id)
  const Icon = icons[definition.type as keyof typeof icons] ?? Waves
  const units = state.settings.units
  const readings = sensorIds.filter(sensor => SENSORS[sensor].device === id).map(sensor => {
    const value = getReading(state, sensor, now)
    return value === null ? SENSORS[sensor].label + ' offline' : `${numberText(sensorValue(sensor, value, units), 2)} ${sensorUnit(sensor, units)}`
  })
  const status = id === 'pump' || id === 'dispenser' ? actuatorState(state, id) : readings.length ? readings.join(' · ')
    : id === 'camera' ? state.snapshots[0] ? `Last capture ${dateText(state.snapshots[0].at)}` : 'No snapshots yet' : connection === 'online' ? 'Ready for commands' : 'Commands unavailable'
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const label = String(form.get('label')).trim()
    if (!label) {
      notify('Enter a device name.', false)
      return
    }
    const connection = String(form.get('connection')) as Connection
    change((farm, at) => updateDevice(farm, id, connection, at, label), 'Device configuration saved.')
    setEditing(false)
  }
  return <article className="panel device-card">
    <div className="device-head"><span className="soft-icon"><Icon size={21} /></span><StatusBadge tone={connection === 'online' ? 'normal' : 'unavailable'}>{titleCase(connection)}</StatusBadge></div>
    <h2>{device.label}</h2><p className="muted">{definition.type}</p>
    <dl className="key-values"><div><dt>Last communication</dt><dd>{dateText(device.lastSeen)}</dd></div><div><dt>Reading or status</dt><dd>{status}</dd></div></dl>
    {editing ? <form className="form-stack" onSubmit={save}>
      <label>Device name<input name="label" defaultValue={device.label} required maxLength={70} /></label>
      {state.settings.demo ? (
        <label>Connection status<select name="connection" defaultValue={device.connection === 'online' ? 'online' : 'offline'}><option value="online">Online</option><option value="offline">Offline</option></select></label>
      ) : (
        <>
          <input type="hidden" name="connection" value={device.connection} />
          <p className="muted">Connection status is detected automatically in Live Mode.</p>
        </>
      )}
      <div className="button-row"><Button type="submit" variant="primary">Save device</Button><Button onClick={() => setEditing(false)}>Cancel</Button></div>
    </form> : <Button icon={Settings2} onClick={() => setEditing(true)} aria-label={`Configure ${device.label}`}>Configure</Button>}
  </article>
}

export function Devices() {
  const { state, change } = useFarm()
  return <>
    <PageHeading title="Devices" description="Monitor connected farm hardware and manage device status." />
    <Panel title="Device Connection Simulator" subtitle="Test device connection states in any device card below." className="demo-panel" action={<span className="soft-icon"><Wifi size={18} /></span>}>
      <Button disabled={!state.settings.demo || deviceIds.every(id => state.devices[id].connection === 'online')} onClick={() => change((farm, at) => deviceIds.reduce((next, id) => updateDevice(next, id, 'online', at), farm), 'All devices are online.')}>Restore all connections</Button>
      {!state.settings.demo && <p className="muted">Enable Demo Mode in Settings to simulate device connections.</p>}
    </Panel>
    <div className="device-grid section-block">{deviceIds.map(id => <DeviceCard key={id} id={id} />)}</div>
  </>
}
