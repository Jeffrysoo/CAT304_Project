import type { FormEvent } from 'react'
import { Save } from 'lucide-react'
import { useFarm } from '../hooks/useFarm'
import { changeSettings } from '../services/farm'
import { MAX_RUNTIME_SECONDS } from '../services/irrigation'
import { Button, Toggle } from './kit'

export function IrrigationEditor() {
  const { state, change, notify } = useFarm()
  const settings = state.settings.irrigation
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const trigger = Number(fields.get('trigger'))
    const target = Number(fields.get('target'))
    if (target <= trigger) {
      notify('Set target moisture above the irrigation trigger.', false)
      return
    }
    const values = {
      trigger, target, runtime: Number(fields.get('runtime')), cooldown: Number(fields.get('cooldown')),
      cutoff: Number(fields.get('cutoff')), fallback: fields.get('fallback') === 'soil' ? 'soil' as const : 'hold' as const,
      weatherAware: fields.get('weather') === 'on',
    }
    change((farm, at) => changeSettings(farm, { ...farm.settings, irrigation: { ...farm.settings.irrigation, ...values } }, at), 'Irrigation rules saved.')
  }
  return <form className="form-stack" onSubmit={submit}>
    <div className="form-grid">
      <label>Moisture trigger (%)<input name="trigger" type="number" min="1" max="99" defaultValue={settings.trigger} required /></label>
      <label>Target moisture (%)<input name="target" type="number" min="2" max="100" defaultValue={settings.target} required /></label>
      <label>Maximum runtime (sec)<input name="runtime" type="number" min="1" max={MAX_RUNTIME_SECONDS} defaultValue={settings.runtime} required /></label>
      <label>Minimum wait (min)<input name="cooldown" type="number" min="1" max="1440" defaultValue={settings.cooldown} required /></label>
      <label>Reservoir cutoff (%)<input name="cutoff" type="number" min="1" max="99" defaultValue={settings.cutoff} required /></label>
      <label>Forecast fallback<select name="fallback" defaultValue={settings.fallback}><option value="hold">Pause automatic watering</option><option value="soil">Use validated soil readings</option></select></label>
    </div>
    <label className="check-row"><input name="weather" type="checkbox" defaultChecked={settings.weatherAware} /> Weather-aware watering</label>
    <Button type="submit" icon={Save} variant="primary">Save Irrigation Rules</Button>
  </form>
}

export function IrrigationToggle() {
  const { state, change } = useFarm()
  return <Toggle label="Automatic irrigation" detail="Start when soil moisture drops below the trigger and safety checks pass." checked={state.settings.irrigation.enabled} onChange={enabled => change((farm, at) => changeSettings(farm, { ...farm.settings, irrigation: { ...farm.settings.irrigation, enabled } }, at), enabled ? 'Automatic irrigation enabled.' : 'Automatic irrigation paused.')} />
}
