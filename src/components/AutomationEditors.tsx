import type { FormEvent } from 'react'
import { CalendarPlus, Save, Trash2 } from 'lucide-react'
import { DAY } from '../data/farm'
import { useFarm } from '../hooks/useFarm'
import { changeSettings, scheduleId } from '../services/farm'
import { MAX_RUNTIME_SECONDS } from '../services/irrigation'
import { dateText, fromLocalDateTime, localDateTime } from '../utils/format'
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
    <Button type="submit" icon={Save} variant="primary">Save irrigation rules</Button>
  </form>
}

export function IrrigationToggle() {
  const { state, change } = useFarm()
  return <Toggle label="Automatic irrigation" detail="Start when soil moisture drops below the trigger and safety checks pass." checked={state.settings.irrigation.enabled} onChange={enabled => change((farm, at) => changeSettings(farm, { ...farm.settings, irrigation: { ...farm.settings.irrigation, enabled } }, at), enabled ? 'Automatic irrigation enabled.' : 'Automatic irrigation paused.')} />
}

export function ScheduleEditor() {
  const { state, now, change, notify } = useFarm()
  const settings = state.settings.fertilizer
  const saveDosage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const dosage = Number(new FormData(event.currentTarget).get('dosage'))
    change((farm, at) => changeSettings(farm, { ...farm.settings, fertilizer: { ...farm.settings.fertilizer, dosage } }, at), 'Fertilizer dosage saved.')
  }
  const addSchedule = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const start = fromLocalDateTime(String(fields.get('start')))
    const everyDays = Number(fields.get('frequency'))
    if (!Number.isFinite(start) || start < Date.now() - 60_000) {
      notify('Choose a future start time in Malaysia time.', false)
      return
    }
    change((farm, at) => changeSettings(farm, {
      ...farm.settings, fertilizer: { ...farm.settings.fertilizer, schedules: [...farm.settings.fertilizer.schedules, { id: scheduleId(), start, everyDays }] },
    }, at), 'Fertilizer schedule added.')
    event.currentTarget.reset()
  }
  const removeSchedule = (id: string) => change((farm, at) => changeSettings(farm, {
    ...farm.settings, fertilizer: { ...farm.settings.fertilizer, schedules: farm.settings.fertilizer.schedules.filter(item => item.id !== id) },
  }, at), 'Schedule removed.')
  return <div className="form-stack">
    <Toggle label="Automatic fertilization" detail="Dispense the configured dosage on enabled schedules." checked={settings.enabled} onChange={enabled => change((farm, at) => changeSettings(farm, { ...farm.settings, fertilizer: { ...farm.settings.fertilizer, enabled } }, at), enabled ? 'Automatic fertilization enabled.' : 'Automatic fertilization paused.')} />
    <form className="form-inline" onSubmit={saveDosage}><label>Dosage (mL)<input name="dosage" type="number" min="1" max="100" step="0.5" defaultValue={settings.dosage} required /></label><Button type="submit" icon={Save}>Save dosage</Button></form>
    <section><h3 className="subheading">Fertilization Schedules</h3>
      {settings.schedules.length ? <ul className="result-history">{settings.schedules.map(schedule => <li key={schedule.id}><div><strong>Every {schedule.everyDays} {schedule.everyDays === 1 ? 'day' : 'days'}</strong><small>Starts {dateText(schedule.start)} MYT</small></div><button className="icon-button" aria-label={`Remove schedule starting ${dateText(schedule.start)}`} onClick={() => removeSchedule(schedule.id)}><Trash2 size={17} /></button></li>)}</ul> : <p className="muted">No fertilizer schedules configured.</p>}
    </section>
    <form className="form-stack" onSubmit={addSchedule}>
      <div className="form-grid"><label>Starts at (Malaysia time)<input type="datetime-local" name="start" defaultValue={localDateTime(now + DAY)} required /></label><label>Repeat every (days)<input type="number" name="frequency" defaultValue={7} min="1" max="365" required /></label></div>
      <Button type="submit" icon={CalendarPlus}>Add schedule</Button>
    </form>
  </div>
}
