import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DAY, MINUTE } from '../src/data/farm'
import { analyze, applyAnalysisResults, isAiAnalysis } from '../src/services/analysis'
import { demoCamera } from '../src/services/camera'
import { changeSettings, createFarm, demoImageInput, restartFarm, setAlertStatus, setEmergency, setWeather, simulateSensor, tickFarm, updateDevice } from '../src/services/farm'
import { makeCsv } from '../src/services/history'
import { actuatorState } from '../src/services/safety'
import { demoActuators } from '../src/services/provider'
import { getReading, sensorStatus } from '../src/services/sensors'
import type { FarmState } from '../src/types/farm'

const start = Date.parse('2026-12-10T02:30:00Z')
const dry = (state: FarmState, at = start) => simulateSensor(state, 'moisture', 'value', at, 19)
const command = (state: FarmState, at: number, actuator: 'pump' | 'dispenser' = 'pump', action: 'start' | 'stop' = 'start') =>
  demoActuators.execute(state, { actuator, action, source: 'manual', requestedAt: at })

test('sensor warnings are shared, deduplicated until the condition clears and independently acknowledged', () => {
  let farm = dry(createFarm(start))
  assert.equal(getReading(farm, 'moisture', start), 19)
  assert.equal(farm.samples.at(-1)?.values.moisture, 19)
  const first = farm.alerts.find(alert => alert.key === 'sensor-moisture-low')
  assert.ok(first)
  farm = setAlertStatus(dry(farm, start + 1000), first.id, true)
  assert.equal(farm.alerts.filter(alert => alert.key === first.key).length, 1)
  assert.ok(farm.alerts.find(alert => alert.id === first.id)?.acknowledged)
  farm = simulateSensor(farm, 'moisture', 'auto', start + 2000)
  assert.ok(farm.alerts.find(alert => alert.id === first.id)?.resolved)
  farm = dry(farm, start + 3000)
  assert.equal(farm.alerts.filter(alert => alert.key === first.key).length, 2)
})

test('dry soil triggers irrigation, gains moisture, uses reservoir water and respects timeout and cooldown', () => {
  let farm = tickFarm(dry(createFarm(start)), start + 1000)
  const run = farm.pump
  assert.ok(run)
  farm = tickFarm(farm, start + 6000)
  assert.ok(Number(farm.sensors.moisture.value) > 19)
  assert.ok(Number(farm.sensors.reservoir.value) < 78)
  farm = tickFarm(farm, run.endsAt + 50)
  assert.equal(farm.pump, null)
  assert.ok(farm.records.find(row => row.type === 'watering' && row.description.includes('Maximum pump runtime')))
  assert.ok(farm.records.find(row => row.type === 'water' && row.at > start && Number(row.value) > 0))
  assert.equal(command(farm, run.endsAt + 100).ok, false)
})

test('rain delays automatic irrigation once per opportunity and the dry scenario resumes after the forecast changes', () => {
  let farm = setWeather(dry(createFarm(start)), 'rain', start)
  farm = tickFarm(tickFarm(farm, start + 1000), start + 2000)
  assert.equal(farm.pump, null)
  assert.equal(farm.records.filter(row => row.type === 'rain-skip').length, 1)
  assert.ok(command(farm, start + 2000).ok)
  farm = tickFarm(setWeather(farm, 'normal', start + 3000), start + 4000)
  assert.equal(farm.pump?.source, 'automatic')
})

test('weather outages and outdated forecasts hold automatic irrigation by default', () => {
  for (const weather of ['unavailable', 'stale'] as const) {
    let farm = setWeather(dry(createFarm(start)), weather, start)
    assert.equal(tickFarm(farm, start + 1000).pump, null)
    farm = changeSettings(farm, { ...farm.settings, irrigation: { ...farm.settings.irrigation, fallback: 'soil' } }, start)
    assert.ok(tickFarm(farm, start + 1000).pump)
  }
})

test('reservoir cutoff blocks new commands and ends an active run at the cutoff', () => {
  const farm = createFarm(start)
  const low = simulateSensor(dry(farm), 'reservoir', 'value', start, 12)
  assert.equal(command(low, start).ok, false)
  assert.equal(tickFarm(low, start + 1000).pump, null)
  assert.equal(sensorStatus(low, 'reservoir', start), 'critical')
  let running = simulateSensor(farm, 'reservoir', 'value', start, 20.5)
  running = command(running, start).state
  assert.ok(running.pump)
  running = tickFarm(running, start + 2000)
  assert.equal(running.pump, null)
  assert.equal(running.sensors.reservoir.value, 20)
})

test('disconnection aborts watering, blocks starts, leaves stop requests available and distinguishes zero', () => {
  const farm = command(createFarm(start), start).state
  assert.ok(farm.pump)
  const offline = updateDevice(farm, 'controller', 'offline', start + 1000)
  assert.equal(offline.pump, null)
  assert.equal(actuatorState(offline, 'pump'), 'Unavailable')
  assert.equal(getReading(offline, 'moisture', start + 1000), null)
  assert.equal(command(offline, start + 1000).ok, false)
  const stop = command(offline, start + 2000, 'pump', 'stop')
  assert.ok(stop.ok)
  assert.match(stop.message, /unavailable/)
  const zero = simulateSensor(createFarm(start), 'moisture', 'value', start, 0)
  assert.equal(getReading(zero, 'moisture', start), 0)
})

test('invalid, stale and missing safety readings block both actuators', () => {
  for (const mode of ['invalid', 'stale', 'missing'] as const) {
    const farm = simulateSensor(createFarm(start), 'moisture', mode, start)
    assert.equal(sensorStatus(farm, 'moisture', start), mode === 'missing' ? 'empty' : mode)
    assert.equal(command(farm, start).ok, false)
    assert.equal(command(farm, start, 'dispenser').ok, false)
    assert.ok(command(farm, start, 'dispenser', 'stop').ok)
  }
  assert.equal(command(createFarm(start), start + 3 * MINUTE).ok, false)
})

test('emergency stop and startup leave equipment off', () => {
  const running = command(createFarm(start), start).state
  const stopped = setEmergency(running, true, start + 1000)
  assert.equal(stopped.pump, null)
  assert.equal(command(stopped, start + 1000, 'dispenser').ok, false)
  assert.equal(restartFarm(running, start + 1000).pump, null)
  assert.ok(command(restartFarm(running, start + 1000), start + 1000, 'pump', 'stop').ok)
})

test('scheduled fertilizer dispenses the configured estimate, records the run and does not repeat the same occurrence', () => {
  let farm = createFarm(start)
  farm = changeSettings(farm, { ...farm.settings, fertilizer: { enabled: true, dosage: 18, schedules: [{ id: 'test', start: start + 1000, everyDays: 1 }] } }, start)
  farm = tickFarm(farm, start + 1000)
  assert.ok(farm.dispenser)
  farm = tickFarm(farm, start + 5000)
  assert.equal(farm.dispenser, null)
  assert.equal(farm.records.find(row => row.type === 'fertilizer')?.value, 18)
  assert.equal(tickFarm(farm, start + 6000).dispenser, null)
})

test('camera disconnection is respected, captures are periodic and demo analysis can only add diagnostics', () => {
  let farm = createFarm(start)
  const offline = updateDevice(farm, 'camera', 'offline', start)
  assert.equal(demoCamera.capture(offline, start).ok, false)
  assert.equal(tickFarm(offline, start + DAY).snapshots.length, offline.snapshots.length)
  farm = tickFarm(farm, start + 46 * MINUTE)
  assert.equal(farm.snapshots.length, 4)
  farm = analyze(farm, demoImageInput, start + 46 * MINUTE + 1, 'possible')
  assert.equal(farm.analyses.find(result => result.kind === 'disease')?.label, 'Possible Disease')
  assert.ok(farm.alerts.some(alert => alert.category === 'Disease'))
  assert.equal(farm.pump, null)
  assert.equal(farm.dispenser, null)
  assert.equal(analyze(farm, { ...demoImageInput, width: 50 }, start + 46 * MINUTE + 2).analyses[0].label, 'Unable to Analyze')
})

test('an AI freshness result records confidence and keeps its alert independent of the demo', () => {
  const result = {
    id: 'freshness-scan', kind: 'freshness' as const, label: 'Wilting', score: 88.4, at: start,
    source: 'AI model · plant.jpg', explanation: 'Check the plant for wilting.', attention: true,
  }
  let farm = applyAnalysisResults(createFarm(start), [result], start, 'AI model')
  assert.ok(isAiAnalysis(farm.analyses[0]))
  assert.equal(farm.records[0].source, 'AI model')
  assert.equal(farm.records[0].value, 88.4)
  const warning = farm.alerts.find(alert => alert.category === 'Freshness')
  assert.ok(warning)
  farm = analyze(farm, { ...demoImageInput, source: 'AI model · uploaded.jpg' }, start + 1000)
  assert.equal(isAiAnalysis(farm.analyses[0]), false)
  assert.equal(farm.alerts.find(alert => alert.id === warning.id)?.resolved, undefined)
  farm = applyAnalysisResults(farm, [{ ...result, id: 'freshness-recheck', label: 'Fresh', attention: false }], start + 2000, 'AI model')
  assert.ok(farm.alerts.find(alert => alert.id === warning.id)?.resolved)
  assert.equal(farm.pump, null)
  assert.equal(farm.dispenser, null)
})

test('CSV preserves quotes, row boundaries, values and spreadsheet-safe text', () => {
  const csv = makeCsv([{ id: '1', at: start, type: 'ph', value: 6.5, status: 'Recorded', source: 'Demo sensor', description: '=Some "text", here' }])
  assert.match(csv, /Date and time \(MYT\)/)
  assert.ok(csv.includes('"Soil pH","6.5"'))
  assert.ok(csv.includes(`"'=Some ""text"", here"`))
})
