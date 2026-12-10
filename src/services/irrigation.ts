import { MINUTE } from '../data/farm'
import type { AutomationCommand, FarmState, Outcome } from '../types/farm'
import { clamp } from '../utils/format'
import { record } from './history'
import { addAlert } from './notifications'
import { actuatorAvailable, validateSafety } from './safety'
import { getReading } from './sensors'
import { demoWeather, rainExpected, weatherOutdated } from './weather'

export const MAX_RUNTIME_SECONDS = 120
const LITRES_PER_SECOND = 0.075
const RESERVOIR_CAPACITY_LITRES = 12
const MOISTURE_POINTS_PER_SECOND = 0.6

const command = (now: number, source: AutomationCommand['source']): AutomationCommand =>
  ({ actuator: 'pump', action: 'start', source, requestedAt: now })

export function irrigationDecision(state: FarmState, now: number) {
  if (state.pump) return 'A simulated watering session is running.'
  const decision = validateSafety(state, command(now, 'automatic'))
  if (!decision.allowed && !['cooldown', 'weather', 'rain', 'moisture', 'active'].includes(decision.code)) return decision.message
  if (!state.settings.irrigation.enabled) return 'Automatic irrigation is off. Manual watering is available when safety checks pass.'
  return decision.allowed ? 'Soil moisture is below the trigger. Automatic watering is ready.' : decision.message
}

export function startWatering(state: FarmState, now: number, source: AutomationCommand['source']): Outcome {
  const decision = validateSafety(state, command(now, source))
  if (!decision.allowed) return { state, message: decision.message, ok: false }
  const duration = clamp(state.settings.irrigation.runtime, 1, MAX_RUNTIME_SECONDS)
  const updated: FarmState = { ...state, pump: { startedAt: now, endsAt: now + duration * 1000, updatedAt: now, source, amount: 0 } }
  return {
    state: record(updated, { at: now, type: 'watering', value: 'Started', status: 'Running', source: source === 'manual' ? 'Manual control' : 'Automation', description: `${source === 'manual' ? 'Manual' : 'Automatic'} demo watering started.` }),
    message: 'Simulated watering started.', ok: true,
  }
}

export function stopWatering(state: FarmState, now: number, reason = 'Manual stop', userInitiated = false): Outcome {
  const available = actuatorAvailable(state, 'pump')
  const message = available ? 'Simulated pump is off.' : 'Simulation stopped. Pump status is unavailable while the connection is down.'
  if (!state.pump) {
    const updated = userInitiated ? record(state, { at: now, type: 'watering', value: 'Stop requested', status: available ? 'Already idle' : 'Unavailable', source: 'Manual control', description: message }) : state
    return { state: updated, message, ok: true }
  }
  const actor = state.pump
  const source = userInitiated || actor.source === 'manual' ? 'Manual control' : 'Automation'
  const stopped = record({ ...state, pump: null, lastWatering: now }, { at: now, type: 'watering', value: 'Stopped', status: available ? 'Stopped' : 'Unavailable', source, description: reason + '. ' + message })
  const amount = Number(actor.amount.toFixed(3))
  const withConsumption = record(stopped, { at: now, type: 'water', value: amount, status: 'Estimated', source, description: 'Estimated water use in litres.' })
  return {
    state: addAlert(withConsumption, { category: 'Irrigation', title: 'Watering session ended', description: reason + '. ' + message, severity: 'info', at: now, route: '/automation' }),
    message, ok: true,
  }
}

export function tickIrrigation(state: FarmState, now: number) {
  const run = state.pump
  if (run) {
    const safety = validateSafety(state, command(now, run.source), true)
    if (!safety.allowed) {
      const stopped = stopWatering(state, now, safety.message.replace(/\.$/, '')).state
      return safety.code === 'rain' ? countRainHold(stopped, now) : stopped
    }
    const moisture = state.sensors.moisture.value
    const reservoir = state.sensors.reservoir.value
    if (moisture === null || reservoir === null) return stopWatering(state, now, 'A safety reading was lost').state
    if (run.source === 'automatic' && moisture >= state.settings.irrigation.target) return stopWatering(state, now, 'Target moisture reached').state
    const limit = Math.min(run.endsAt, run.startedAt + clamp(state.settings.irrigation.runtime, 1, MAX_RUNTIME_SECONDS) * 1000)
    const until = Math.min(now, limit)
    const seconds = Math.max(0, (until - run.updatedAt) / 1000)
    const remainingWater = Math.max(0, (reservoir - state.settings.irrigation.cutoff) * RESERVOIR_CAPACITY_LITRES / 100)
    const water = Math.min(remainingWater, seconds * LITRES_PER_SECOND)
    const nextMoisture = clamp(moisture + water / LITRES_PER_SECOND * MOISTURE_POINTS_PER_SECOND, 0, 100)
    const nextReservoir = clamp(reservoir - water / RESERVOIR_CAPACITY_LITRES * 100, 0, 100)
    const updated: FarmState = seconds === 0 ? state : {
      ...state, pump: { ...run, updatedAt: until, amount: run.amount + water }, sensors: {
        ...state.sensors, moisture: { ...state.sensors.moisture, value: nextMoisture }, reservoir: { ...state.sensors.reservoir, value: nextReservoir },
      },
    }
    if (remainingWater <= seconds * LITRES_PER_SECOND) return stopWatering(updated, now, 'Reservoir safety cutoff reached').state
    if (run.source === 'automatic' && nextMoisture >= state.settings.irrigation.target) return stopWatering(updated, now, 'Target moisture reached').state
    return now >= limit ? stopWatering(updated, now, 'Maximum pump runtime reached').state : updated
  }
  if (!state.settings.irrigation.enabled) return state.rainHold ? { ...state, rainHold: false } : state
  const safety = validateSafety(state, command(now, 'automatic'))
  if (safety.code === 'rain') return countRainHold(state, now)
  const next = state.rainHold && !rainHoldContinues(state, now) ? { ...state, rainHold: false } : state
  return safety.allowed ? startWatering(next, now, 'automatic').state : next
}

function rainHoldContinues(state: FarmState, now: number) {
  const forecast = demoWeather.forecast(state)
  const moisture = getReading(state, 'moisture', now)
  return state.settings.irrigation.weatherAware && moisture !== null && moisture < state.settings.irrigation.trigger
    && forecast !== null && !weatherOutdated(forecast, now) && rainExpected(forecast)
}

function countRainHold(state: FarmState, now: number) {
  if (state.rainHold) return state
  const updated = record({ ...state, rainHold: true }, { at: now, type: 'rain-skip', value: 1, status: 'Postponed', source: 'Automation', description: 'A simulated watering opportunity was postponed due to expected rain.' })
  return addAlert(updated, { category: 'Irrigation', title: 'Watering postponed for rain', description: 'Expected rain interrupted automatic watering plans.', severity: 'info', at: now, route: '/weather' })
}

export function nextIrrigation(state: FarmState, now: number): number | null {
  if (!state.settings.irrigation.enabled || state.pump) return null
  const decision = validateSafety(state, command(now, 'automatic'))
  if (decision.allowed) return now
  if (decision.code !== 'cooldown' || state.lastWatering === null) return null
  const next = state.lastWatering + state.settings.irrigation.cooldown * MINUTE
  return validateSafety({ ...state, lastWatering: null }, command(now, 'automatic')).allowed ? next : null
}
