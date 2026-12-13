import type { FormEvent } from 'react'
import { Save } from 'lucide-react'
import { SENSORS } from '../data/farm'
import { useFarm } from '../hooks/useFarm'
import { changeSettings } from '../services/farm'
import type { SensorId } from '../types/farm'
import { Button } from './kit'

export function ThresholdEditor({ ids }: { ids: readonly SensorId[] }) {
  const { state, change, notify } = useFarm()
  const thresholds = state.settings.thresholds
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const next = { ...thresholds }
    for (const id of ids) {
      const min = Number(fields.get(id + '-min'))
      const max = Number(fields.get(id + '-max'))
      if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
        notify(`${SENSORS[id].label}: the minimum must be lower than the maximum.`, false)
        return
      }
      next[id] = { min, max }
    }
    change((farm, at) => changeSettings(farm, { ...farm.settings, thresholds: next }, at), 'Target ranges saved.')
  }
  return <form className="form-stack" onSubmit={submit}>
    {ids.map(id => {
      const sensor = SENSORS[id]
      return <fieldset className="threshold-fields" key={id}>
        {ids.length > 1 && <legend>{sensor.label}</legend>}
        <div className="form-grid">
          <label>Minimum ({sensor.unit})<input type="number" min={sensor.floor} max={sensor.limit} step={sensor.step} name={id + '-min'} defaultValue={thresholds[id].min} required /></label>
          <label>Maximum ({sensor.unit})<input type="number" min={sensor.floor} max={sensor.limit} step={sensor.step} name={id + '-max'} defaultValue={thresholds[id].max} required /></label>
        </div>
      </fieldset>
    })}
    <Button icon={Save} variant="primary" type="submit">Save Targets</Button>
  </form>
}
