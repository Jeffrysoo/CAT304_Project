import { MINUTE } from '../data/farm'
import type { AutomationCommand, FarmState, SafetyDecision } from '../types/farm'
import { deviceConnection } from './devices'
import { getReading } from './sensors'
import { demoWeather, rainExpected, weatherOutdated } from './weather'

const blocked = (code: SafetyDecision['code'], message: string): SafetyDecision => ({ allowed: false, code, message })
const ready: SafetyDecision = { allowed: true, code: 'ready', message: 'Safety checks passed. The actuator is ready.' }

export function actuatorAvailable(state: FarmState, actuator: AutomationCommand['actuator']) {
  return deviceConnection(state, actuator) === 'online'
}

export function actuatorState(state: FarmState, actuator: AutomationCommand['actuator']) {
  if (!actuatorAvailable(state, actuator)) return 'Offline'
  return state[actuator] ? (actuator === 'pump' ? 'Watering' : 'Dispensing') : 'Idle'
}

export function validateSafety(state: FarmState, command: AutomationCommand, ongoing = false): SafetyDecision {
  const { actuator, source, requestedAt: now } = command
  if (command.action === 'stop') return ready
  if (state.emergency) return blocked('emergency', 'Emergency stop is active. Clear it before starting equipment.')
  if (!actuatorAvailable(state, actuator)) return blocked('hardware', `The ${actuator === 'pump' ? 'water pump' : 'fertilizer dispenser'} or controller is disconnected.`)
  if (!state.settings.demo) return blocked('demo', 'Enable Demo Mode in Settings to run controls.')
  if (!ongoing && (state.pump || state.dispenser)) return blocked('active', 'Wait for the current equipment cycle to finish.')
  const moisture = getReading(state, 'moisture', now)
  const reservoir = getReading(state, 'reservoir', now)
  if (moisture === null || reservoir === null) return blocked('sensor', 'Watering and dispensing are paused because a safety sensor is missing, invalid, stale or disconnected.')
  const rules = state.settings.irrigation
  if (actuator === 'dispenser') return ready
  if (reservoir <= rules.cutoff) return blocked('reservoir', 'Watering is blocked because the reservoir is at or below its safety cutoff.')
  if (!ongoing && state.lastWatering !== null && now - state.lastWatering < rules.cooldown * MINUTE) {
    return blocked('cooldown', 'Watering is in its minimum rest period.')
  }
  if (!ongoing && source === 'automatic' && moisture >= rules.trigger) return blocked('moisture', 'Watering is unnecessary because soil moisture is sufficient.')
  if (source === 'automatic' && rules.weatherAware) {
    const forecast = demoWeather.forecast(state)
    const usable = forecast !== null && !weatherOutdated(forecast, now)
    if (!usable && rules.fallback === 'hold') return blocked('weather', 'Automatic watering is paused while the forecast is unavailable or outdated.')
    if (usable && rainExpected(forecast)) return blocked('rain', 'Rain is expected. Automatic watering has been postponed.')
  }
  return ready
}
