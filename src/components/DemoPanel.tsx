import { FlaskConical, X } from 'lucide-react'
import { scenarios } from '../data/farm'
import { useFarm } from '../hooks/useFarm'
import { runScenario } from '../services/farm'
import { Button, Panel } from './kit'

export function DemoPanel({ onClose }: { onClose?(): void }) {
  const { state, change } = useFarm()
  return <Panel title="Demo control panel" subtitle="Apply a test scenario to the shared farm simulation." className="demo-panel" action={onClose && <button className="icon-button" onClick={onClose} aria-label="Close demo controls"><X size={19} /></button>}>
    <div className="scenario-grid">{scenarios.map(scenario => <Button key={scenario.id} icon={FlaskConical} disabled={!state.settings.demo} onClick={() => change((current, now) => runScenario(current, scenario.id, now), scenario.label + ' applied.')}>{scenario.label}</Button>)}</div>
    {!state.settings.demo && <p className="muted">Enable Demo Mode in Settings to apply scenarios.</p>}
  </Panel>
}
