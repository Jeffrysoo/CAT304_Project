import { useEffect, useState, type FormEvent } from 'react'
import { Save, Trash2 } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { IrrigationEditor, IrrigationToggle, ScheduleEditor } from '../components/AutomationEditors'
import { DemoPanel } from '../components/DemoPanel'
import { ThresholdEditor } from '../components/ThresholdEditor'
import { Button, ConfirmationDialog, PageHeading, Panel, Toggle } from '../components/kit'
import { LOCATIONS } from '../data/farm'
import { useFarm } from '../hooks/useFarm'
import { changeSettings, createFarm } from '../services/farm'
import { sensorIds, type Settings as FarmSettings } from '../types/farm'

export function Settings() {
  const { state, change, notify } = useFarm()
  const [reset, setReset] = useState(false)
  const [generation, setGeneration] = useState(0)
  const { hash } = useLocation()
  const config = state.settings
  useEffect(() => {
    if (hash === '#demo') document.getElementById('demo')?.scrollIntoView({ block: 'start' })
  }, [hash])

  const saveFarm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const farm = String(form.get('farm')).trim()
    const crop = String(form.get('crop')).trim()
    if (!farm || !crop) {
      notify('Enter both a farm name and a crop name.', false)
      return
    }
    const location = String(form.get('location'))
    const units = String(form.get('units')) as FarmSettings['units']
    change((current, at) => changeSettings(current, {
      ...current.settings, farm, crop, location, units,
      locationCoordinates: location === current.settings.location ? current.settings.locationCoordinates : undefined,
    }, at), 'Farm settings saved.')
  }
  const saveIntervals = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const readingInterval = Number(data.get('readings'))
    const cameraInterval = Number(data.get('camera'))
    change((farm, at) => changeSettings(farm, { ...farm.settings, readingInterval, cameraInterval }, at), 'Reading and camera intervals saved.')
  }
  const saveLabels = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const labels = config.freshnessLabels.map((_, index) => String(form.get('label-' + index)).trim())
    if (labels.some(label => !label) || new Set(labels.map(label => label.toLowerCase())).size < labels.length) {
      notify('Enter four different freshness labels.', false)
      return
    }
    change((farm, at) => changeSettings(farm, { ...farm.settings, freshnessLabels: labels as FarmSettings['freshnessLabels'] }, at), 'Freshness labels saved.')
  }
  const togglePreference = (key: 'events' | 'warnings', checked: boolean) => change((farm, at) => changeSettings(farm, { ...farm.settings, notifications: { ...farm.settings.notifications, [key]: checked } }, at), 'Notification preference saved.')
  return <>
    <PageHeading title="Settings" description="Make HarvestGuard match your farm, crop and monitoring preferences." />
    <div key={generation} className="stack">
      <div className="grid-two">
        <div className="stack">
          <Panel title="Farm Details" subtitle="Malaysia time · Asia/Kuala_Lumpur">
            <form className="form-stack" onSubmit={saveFarm}>
              <div className="form-grid"><label>Farm name<input name="farm" maxLength={50} defaultValue={config.farm} required /></label><label>Crop species or name<input key={config.crop} name="crop" maxLength={50} defaultValue={config.crop} required /></label>
                <label>Location<select name="location" defaultValue={config.location}>
                  {!LOCATIONS.includes(config.location) && <option>{config.location}</option>}
                  {LOCATIONS.map(location => <option key={location}>{location}</option>)}
                </select></label>
                <label>Display units<select name="units" defaultValue={config.units}><option value="metric">Metric · Celsius</option><option value="imperial">Imperial · Fahrenheit</option></select></label>
              </div><Button type="submit" variant="primary" icon={Save}>Save Farm Details</Button>
            </form>
          </Panel>
          <Panel title="Notifications" subtitle="Critical messages always appear as unread.">
            <Toggle label="Activity notifications" detail="Show watering, fertilizer and system information in the unread count." checked={config.notifications.events} onChange={value => togglePreference('events', value)} />
            <Toggle label="Warning notifications" detail="Show environmental, plant health and device warnings in the unread count." checked={config.notifications.warnings} onChange={value => togglePreference('warnings', value)} />
          </Panel>
          <Panel title="Sensor Thresholds" subtitle="Set target ranges in each sensor’s base unit."><ThresholdEditor ids={sensorIds} /></Panel>
        </div>
        <div className="stack">
          <Panel title="Reading Intervals" subtitle="Set how often sensors and the camera record new data.">
            <form className="form-stack" onSubmit={saveIntervals}><div className="form-grid">
              <label>Sensor interval (seconds)<input type="number" name="readings" min="5" max="3600" step="1" defaultValue={config.readingInterval} required /></label>
              <label>Camera interval (minutes)<input type="number" name="camera" min="1" max="1440" step="1" defaultValue={config.cameraInterval} required /></label>
            </div><Button type="submit" variant="primary" icon={Save}>Save Intervals</Button></form>
          </Panel>
          <Panel title="Freshness Labels" subtitle="Provisional classes for future model configuration.">
            <form className="form-stack" onSubmit={saveLabels}><div className="form-grid">{['Fresh label', 'Early wilt label', 'Wilted label', 'Unavailable label'].map((label, index) => <label key={label}>{label}<input name={'label-' + index} defaultValue={config.freshnessLabels[index]} maxLength={40} required /></label>)}</div><Button type="submit" variant="primary" icon={Save}>Save Labels</Button></form>
          </Panel>
          <Panel title="Irrigation Rules"><IrrigationToggle /><IrrigationEditor /></Panel>
          <Panel title="Fertilization Schedules"><ScheduleEditor /></Panel>
        </div>
      </div>
      <div id="demo" className="scroll-target stack">
        <Panel title="Demo Mode" subtitle="The simulation provides sample readings, forecasts, camera snapshots and actuator activity.">
          <Toggle label="Run farm simulation" detail="Pausing stops simulated equipment and keeps saved settings and history." checked={config.demo} onChange={demo => change((farm, at) => changeSettings(farm, { ...farm.settings, demo }, at), demo ? 'Demo Mode enabled.' : 'Switched to Live Mode. Unconnected hardware will appear offline.')} />
          <Button icon={Trash2} variant="danger" onClick={() => setReset(true)}>Reset Demonstration Data</Button>
        </Panel>
        {config.demo && <DemoPanel />}
      </div>
    </div>
    {reset && <ConfirmationDialog title="Reset Demonstration Data?" description="This clears your saved settings, records, alerts and simulated device changes in this browser and restores the starter farm." confirmLabel="Reset Demo Data" danger onCancel={() => setReset(false)} onConfirm={() => { change((_, at) => createFarm(at), 'Demonstration data reset.'); setGeneration(generation + 1); setReset(false) }} />}
  </>
}
