import { demoAnalysis, type AnalysisProvider } from './analysis'
import { demoCamera, type CameraProvider } from './camera'
import { tickFarm } from './farm'
import { startFertilizing, stopFertilizing } from './fertilization'
import { startWatering, stopWatering } from './irrigation'
import { demoSensors, type SensorProvider } from './sensors'
import { localSettings, type SettingsRepository } from './settings'
import { demoWeather, type WeatherProvider } from './weather'
import type { AutomationCommand, FarmState, Outcome } from '../types/farm'

export interface ActuatorProvider { execute(state: FarmState, command: AutomationCommand): Outcome }

export const demoActuators: ActuatorProvider = {
  execute(state, command) {
    const { actuator, action, source, requestedAt } = command
    if (actuator === 'pump') return action === 'start'
      ? startWatering(state, requestedAt, source)
      : stopWatering(state, requestedAt, 'Manual stop requested', true)
    return action === 'start' ? startFertilizing(state, requestedAt, source)
      : stopFertilizing(state, requestedAt, 'Manual stop requested.', true)
  },
}

export interface FarmProvider {
  sensors: SensorProvider
  camera: CameraProvider
  analysis: AnalysisProvider
  weather: WeatherProvider
  actuators: ActuatorProvider
  settings: SettingsRepository
  advance(state: FarmState, now: number): FarmState
}

export const demoProvider: FarmProvider = {
  sensors: demoSensors, camera: demoCamera, analysis: demoAnalysis,
  weather: demoWeather, actuators: demoActuators, settings: localSettings, advance: tickFarm,
}
