import { CircleStop, Droplets, FlaskConical, ShieldAlert, ShieldCheck } from 'lucide-react'
import { AutomationControl, AutomationHistory } from '../components/AutomationControl'
import { IrrigationEditor, IrrigationToggle, ScheduleEditor } from '../components/AutomationEditors'
import { WaterLevelIndicator } from '../components/FarmCards'
import { ManualConfirmation } from '../components/ManualConfirmation'
import { Button, PageHeading, Panel, StatusBadge } from '../components/kit'
import { useActuator } from '../components/useActuator'
import { useFarm } from '../hooks/useFarm'
import { setEmergency } from '../services/farm'
import { nextFertilization } from '../services/fertilization'
import { sendEmergencyStop } from '../services/hardwareApi'
import { irrigationDecision, nextIrrigation } from '../services/irrigation'
import { actuatorAvailable, actuatorState } from '../services/safety'
import { getReading } from '../services/sensors'
import { dateText } from '../utils/format'

export function Automation() {
  const { state, now, change } = useFarm()
  const { pending, setPending, execute, decision } = useActuator()
  const nextWater = nextIrrigation(state, now)
  const nextFertilizer = nextFertilization(state, now)
  const pump = actuatorState(state, 'pump')
  const dispenser = actuatorState(state, 'dispenser')
  const pumpOnline = actuatorAvailable(state, 'pump')
  const dispenserOnline = actuatorAvailable(state, 'dispenser')
  const pumpDecision = decision('pump')
  const fertilizerDecision = decision('dispenser')
  const irrigationHistory = state.records.filter(record => record.type === 'watering' || record.type === 'rain-skip').slice(0, 5)
  const fertilizerHistory = state.records.filter(record => record.type === 'fertilizer').slice(0, 5)
  return <>
    <PageHeading title="Automation" description="Manage watering and fertilizer schedules with built-in safety controls." />
    <section className={`safety-banner ${state.emergency ? 'safety-banner--active' : ''}`}><span className="soft-icon">{state.emergency ? <ShieldAlert /> : <ShieldCheck />}</span><div><h2>{state.emergency ? 'Emergency Stop Active' : 'Actuator Safety'}</h2><p>{state.emergency ? 'New actuator starts are blocked until you clear the stop.' : 'Stop the pump and fertilizer dispenser at any time.'}</p></div>
      <Button icon={CircleStop} variant={state.emergency ? 'secondary' : 'danger'} disabled={!state.emergency && !pumpOnline && !dispenserOnline} onClick={() => {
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
      <AutomationControl name="Fertilizer Control" description="Fertilizer dispenser" status={dispenser}>
        <dl className="key-values">
          <div><dt>Automatic scheduling</dt><dd><StatusBadge tone={state.settings.fertilizer.enabled ? 'normal' : 'unavailable'}>{state.settings.fertilizer.enabled ? 'Enabled' : 'Paused'}</StatusBadge></dd></div>
          <div><dt>Configured dosage</dt><dd>{state.settings.fertilizer.dosage} mL</dd></div>
          <div><dt>Last fertilization</dt><dd>{dateText(state.lastFertilizing)}</dd></div>
          <div><dt>Next scheduled fertilization</dt><dd>{nextFertilizer ? dateText(nextFertilizer.at) : 'No session scheduled'}</dd></div>
        </dl>
        <div className="button-row"><Button icon={FlaskConical} variant="primary" disabled={!fertilizerDecision.allowed} onClick={() => setPending('dispenser')}>Dispense Fertilizer</Button><Button icon={CircleStop} disabled={!dispenserOnline} onClick={() => execute('dispenser', 'stop')}>Stop Dispensing</Button></div>
        {!fertilizerDecision.allowed && dispenser !== 'Dispensing' && <p className="muted">{fertilizerDecision.message}</p>}
      </AutomationControl>
    </div>
    <div className="grid-two section-block">
      <Panel title="Irrigation Rules" subtitle="Configure automatic watering thresholds and limits"><IrrigationEditor /></Panel>
      <Panel title="Fertilization Schedules" subtitle="Configure fertilizer dosage and schedule frequency"><ScheduleEditor /></Panel>
    </div>
    <div className="grid-two section-block">
      <Panel title="Previous Watering Activity"><AutomationHistory items={irrigationHistory.map(item => ({ id: item.id, title: item.description, when: dateText(item.at) + ' · ' + item.source }))} /></Panel>
      <Panel title="Previous Fertilization Activity"><AutomationHistory items={fertilizerHistory.map(item => ({ id: item.id, title: item.description, when: dateText(item.at) + ' · ' + item.source }))} /></Panel>
    </div>
    {pending && <ManualConfirmation actuator={pending} close={() => setPending(null)} start={() => execute(pending, 'start')} />}
  </>
}
