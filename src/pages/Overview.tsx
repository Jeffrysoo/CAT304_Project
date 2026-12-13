import { useState, type CSSProperties } from 'react'
import { Camera, Clock3, Droplets, FlaskConical, Leaf, ScanLine, Sprout, Timer } from 'lucide-react'
import { CameraPreview, HERO_IMAGE } from '../components/CameraPreview'
import { SensorCard } from '../components/SensorCard'
import { PlantHealthCard, ReservoirCard, WeatherCard } from '../components/FarmCards'
import { ActivityTimeline, ActionLink, AlertCard, Button, EmptyState, PageHeading, Panel, RangeSelect, StatusBadge } from '../components/kit'
import { SensorChart, useSensorPoints } from '../components/charts'
import { DemoPanel } from '../components/DemoPanel'
import { useActuator } from '../components/useActuator'
import { ManualConfirmation } from '../components/ManualConfirmation'
import { useFarm } from '../hooks/useFarm'
import { SENSORS, type TimeRange } from '../data/farm'
import { sensorIds, type SensorId } from '../types/farm'
import { analyze, applyAnalysisResults } from '../services/analysis'
import { cameraOnline } from '../services/camera'
import { deviceConnection } from '../services/devices'
import { predictSnapshotWithApi } from '../services/diseaseApi'
import { demoImageInput } from '../services/farm'
import { irrigationDecision } from '../services/irrigation'
import { actuatorState } from '../services/safety'
import { displayedSensorReading } from '../services/sensors'
import { dateText, numberText, since } from '../utils/format'

export function Overview() {
  const { state, cloudSensors, now, provider, change, apiHealth, setApiHealth, analyzingCapture, captureAndAnalyze } = useFarm()
  const { pending, setPending, execute, decision } = useActuator()
  const [showDemo, setShowDemo] = useState(false)
  const [analyzingPlant, setAnalyzingPlant] = useState(false)
  const [range, setRange] = useState<TimeRange>('day')
  const [sensor, setSensor] = useState<SensorId>('moisture')
  const series = useSensorPoints(state.samples, sensor, range, now, state.settings.units)
  const snapshot = state.snapshots[0]
  const latestHealth = ['freshness', 'disease'].map(kind => state.analyses.find(result => result.kind === kind))
  const health = latestHealth.some(result => result?.attention)
  const healthUnknown = latestHealth.some(result => result?.score == null)
  const controllerOnline = deviceConnection(state, 'controller') === 'online'
  const sensorAttention = sensorIds.some(id => displayedSensorReading(state, id, now, cloudSensors.latest).status !== 'normal')
  const hasCloudReadings = Object.keys(cloudSensors.latest).length > 0
  const watering = actuatorState(state, 'pump')
  const recentRecords = state.records.filter(row => row.type !== 'water' && row.type !== 'freshness').slice(0, 4)
  const water = state.records.filter(row => row.type === 'water' && typeof row.value === 'number').reduce((sum, row) => sum + Number(row.value), 0)
  const fertilizer = state.records.filter(row => row.type === 'fertilizer' && typeof row.value === 'number').reduce((sum, row) => sum + Number(row.value), 0)
  const sessions = state.records.filter(row => row.type === 'watering' && row.value === 'Started').length
  const skips = state.records.filter(row => row.type === 'rain-skip').length
  const warnings = state.alerts.filter(alert => alert.category === 'Disease' || alert.category === 'Freshness').length
  const analyzeLatestPlant = async () => {
    if (!snapshot || analyzingPlant || analyzingCapture) return
    setAnalyzingPlant(true)
    try {
      const results = await predictSnapshotWithApi(snapshot, Date.now())
      setApiHealth({ ...apiHealth, ok: true })
      change((farm, at) => applyAnalysisResults(farm, results, at, 'AI model', Boolean(snapshot.live)), 'AI plant health analysis complete.')
    } catch {
      setApiHealth({ ok: false })
      change((farm, at) => analyze(farm, demoImageInput, at, undefined, provider.analysis), 'AI API offline — used local fallback analysis.')
    } finally {
      setAnalyzingPlant(false)
    }
  }
  return <>
    <PageHeading title="Farm Overview" description="Here’s what’s happening on your farm today." action={state.settings.demo ? <Button icon={FlaskConical} onClick={() => setShowDemo(!showDemo)} aria-expanded={showDemo}>Demo Controls</Button> : undefined} />
    {state.settings.demo && showDemo && <DemoPanel onClose={() => setShowDemo(false)} />}
    <section className="hero" style={{ '--hero-photo': `url("${HERO_IMAGE}")` } as CSSProperties}>
      <div className="hero-content">
        <div className="hero-crop"><Sprout size={15} />{state.settings.crop}<span />{state.settings.farm}</div>
        <p className="hero-greeting">Welcome back, grower.</p>
        <h2>{health ? 'Your plants need a closer look' : sensorAttention || healthUnknown ? 'Let’s check on your plants' : 'Your plants are thriving!'}</h2>
        <p className="hero-description">{!controllerOnline && hasCloudReadings ? 'Viewing sensor readings from Supabase.' : !controllerOnline ? 'Connect your farm controller or sign in under Settings to view remote readings.' : health ? 'A recent plant health analysis flagged foliage for review.' : sensorAttention ? 'Some sensors are outside their target ranges or need attention.' : healthUnknown ? 'Analyze a clear photo to update your plant health status.' : 'Your growing conditions are within the configured target ranges.'}</p>
        <div className="hero-actions"><ActionLink to="/plant-health" icon={Leaf} primary>View Plant Health</ActionLink><StatusBadge tone={health || sensorAttention ? 'warning' : healthUnknown ? 'unavailable' : 'normal'}>{health ? 'Review plant health' : sensorAttention ? 'Check conditions' : healthUnknown ? 'Health check pending' : 'Healthy growing conditions'}</StatusBadge></div>
        <span className="hero-caption"><Clock3 size={14} />{snapshot ? `Latest capture ${dateText(snapshot.at, { hour: 'numeric', minute: '2-digit' })}` : 'No camera snapshot'}</span>
      </div>
    </section>
    <section className="section-block" aria-labelledby="environment-heading">
      <div className="section-heading"><div><h2 id="environment-heading">Growing Conditions</h2><p>Live sensor readings and configured target ranges</p></div><ActionLink to="/environment">View Environment</ActionLink></div>
      <div className="sensor-grid">{sensorIds.map(id => <SensorCard key={id} id={id} state={state} now={now} cloud={cloudSensors.latest} />)}</div>
    </section>
    <div className="grid-wide section-block">
      <Panel title="Environmental Trends" subtitle="Explore changes in your growing conditions" className="overview-chart" action={<RangeSelect value={range} onChange={setRange} />}>
        <div className="filter-tabs" role="group" aria-label="Trend sensor">{sensorIds.map(id => <Button key={id} variant={sensor === id ? 'primary' : 'secondary'} aria-pressed={sensor === id} onClick={() => setSensor(id)}>{SENSORS[id].label}</Button>)}</div>
        <SensorChart id={sensor} data={series} range={range} units={state.settings.units} height={205} />
      </Panel>
      <Panel title="Plant Camera" subtitle={snapshot ? 'Captured ' + since(snapshot.at, now).toLowerCase() : 'Awaiting first snapshot'} action={<StatusBadge tone={cameraOnline(state) ? 'normal' : 'unavailable'}>{cameraOnline(state) ? 'Online' : 'Offline'}</StatusBadge>}>
        <CameraPreview snapshot={snapshot} online={cameraOnline(state)} compact />
        <div className="button-row panel-footer"><ActionLink to="/plant-health" icon={Camera}>Open Camera</ActionLink></div>
      </Panel>
    </div>
    <Panel title="Quick Actions" className="section-block">
      <div className="quick-actions">
        <Button icon={Droplets} variant="primary" onClick={() => setPending('pump')} disabled={!decision('pump').allowed} title={decision('pump').message}>Water Now</Button>
        <Button icon={Camera} onClick={() => { void captureAndAnalyze() }} disabled={!cameraOnline(state) || analyzingCapture}>Capture &amp; Analyze</Button>
        <Button icon={ScanLine} onClick={() => { void analyzeLatestPlant() }} disabled={!snapshot || analyzingPlant || analyzingCapture}>{analyzingPlant ? 'Analyzing…' : 'Analyze Latest Image'}</Button>
        <ActionLink to="/history" icon={Clock3}>View History</ActionLink>
      </div>
    </Panel>
    <div className="grid-two section-block"><PlantHealthCard state={state} /><WeatherCard state={state} now={now} />
      <Panel title="Automation" subtitle="Irrigation and fertilizer controls" action={<ActionLink to="/automation" icon={Timer}>Manage</ActionLink>}><div className="inline-status"><StatusBadge tone={watering === 'Offline' ? 'unavailable' : 'normal'}>{watering}</StatusBadge><span>{state.settings.irrigation.enabled ? 'Automatic irrigation enabled' : 'Automatic irrigation off'}</span></div><p className="muted">{irrigationDecision(state, now)}</p></Panel>
      <ReservoirCard state={state} now={now} />
      <Panel title="Recent Alerts" action={<ActionLink to="/alerts">View Alerts</ActionLink>}>{state.alerts.length ? state.alerts.slice(0, 3).map(alert => <AlertCard key={alert.id} alert={alert} compact />) : <EmptyState title="No alerts yet" />}</Panel>
      <Panel title="Recent Activity" action={<ActionLink to="/history">View Activity</ActionLink>}><ActivityTimeline records={recentRecords} /></Panel>
    </div>
    <Panel title="Sustainability Overview" subtitle="Resource totals supporting SDG 2 · Zero Hunger and SDG 12 · Responsible Consumption and Production" className="section-block sustainability-panel">
      <dl className="sustainability-grid">
        <div><dt>Estimated water</dt><dd>{numberText(water, 2)} L</dd></div><div><dt>Watering sessions</dt><dd>{sessions}</dd></div>
        <div><dt>Estimated fertilizer</dt><dd>{numberText(fertilizer)} mL</dd></div><div><dt>Rain postponements</dt><dd>{skips}</dd></div><div><dt>Plant health warnings</dt><dd>{warnings}</dd></div>
      </dl>
    </Panel>
    {pending && <ManualConfirmation actuator={pending} close={() => setPending(null)} start={() => execute(pending, 'start')} />}
  </>
}
