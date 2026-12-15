import { CircleStop, Droplets, ShieldAlert, ShieldCheck } from 'lucide-react'
import { AutomationControl, AutomationHistory } from '../components/AutomationControl'
import { IrrigationEditor, IrrigationToggle } from '../components/AutomationEditors'
import { WaterLevelIndicator } from '../components/FarmCards'
import { ManualConfirmation } from '../components/ManualConfirmation'
import { Button, PageHeading, Panel } from '../components/kit'
import { useActuator } from '../components/useActuator'
import { useFarm } from '../hooks/useFarm'
import { setEmergency } from '../services/farm'
import { sendEmergencyStop } from '../services/hardwareApi'
import { irrigationDecision, nextIrrigation } from '../services/irrigation'
import { actuatorAvailable, actuatorState } from '../services/safety'
import { getReading } from '../services/sensors'
import { dateText } from '../utils/format'

export function Automation() {
  const { state, now, change } = useFarm()
  const { pending, setPending, execute, decision } = useActuator()
  const nextWater = nextIrrigation(state, now)
  const pump = actuatorState(state, 'pump')
  const pumpOnline = actuatorAvailable(state, 'pump')
  const pumpDecision = decision('pump')
  const irrigationHistory = state.records.filter(record => record.type === 'watering' || record.type === 'rain-skip')
  return <>
    <PageHeading title="Automation" description="Manage watering with built-in safety controls." />
    <section className={`safety-banner ${state.emergency ? 'safety-banner--active' : ''}`}><span className="soft-icon">{state.emergency ? <ShieldAlert /> : <ShieldCheck />}</span><div><h2>{state.emergency ? 'Emergency Stop Active' : 'Pump Safety'}</h2><p>{state.emergency ? 'Watering is blocked until you clear the stop.' : 'Stop the water pump at any time.'}</p></div>
      <Button icon={CircleStop} variant={state.emergency ? 'secondary' : 'danger'} disabled={!state.emergency && !pumpOnline} onClick={() => {
        const nextEmergency = !state.emergency
        change((farm, at) => setEmergency(farm, nextEmergency, at), nextEmergency ? 'Emergency stop activated.' : 'Emergency stop cleared.')
        if (!state.settings.demo) void sendEmergencyStop(nextEmergency)
      }}>{state.emergency ? 'Clear Emergency Stop' : 'Emergency Stop'}</Button></section>
    <div className="grid-two section-block">
      <AutomationControl name="Irrigation Control" description="Water pump" status={pump}>
        <IrrigationToggle />
        <div className="decision-box"><strong>Current decision</strong><p>{irrigationDecision(state, now)}</p></div>
        <WaterLevelIndicator value={getReading(state, 'reservoir', now)} />
        <dl className="key-values"><div><dt>Next watering</dt><dd>{nextWater === null ? 'No session scheduled' : nextWater <= now ? 'Next safety check' : dateText(nextWater)}</dd></div><div><dt>Last watering ended</dt><dd>{dateText(state.lastWatering)}</dd></div>{state.pump && <div><dt>Runtime cutoff in</dt><dd>{Math.max(0, Math.ceil((state.pump.endsAt - now) / 1000))} sec</dd></div>}</dl>
        <div className="button-row"><Button icon={Droplets} variant="primary" disabled={!pumpDecision.allowed} onClick={() => setPending('pump')}>Water Now</Button><Button icon={CircleStop} disabled={!pumpOnline} onClick={() => execute('pump', 'stop')}>Stop Watering</Button></div>
        {!pumpDecision.allowed && pump !== 'Watering' && <p className="muted">{pumpDecision.message}</p>}
      </AutomationControl>
      <Panel title="Irrigation Rules" subtitle="Configure automatic watering thresholds and limits"><IrrigationEditor /></Panel>
    </div>
    <div className="section-block">
      <Panel title="Previous Watering Activity"><AutomationHistory items={irrigationHistory.map(item => ({ id: item.id, title: item.description, when: dateText(item.at) + ' · ' + item.source }))} /></Panel>
    </div>
    {pending && <ManualConfirmation close={() => setPending(null)} start={() => execute(pending, 'start')} />}
  </>
}
