export const sensorIds = ['moisture', 'temperature', 'humidity', 'light', 'reservoir'] as const
export type SensorId = typeof sensorIds[number]
export type DeviceId = 'controller' | 'camera' | 'soil' | 'climate' | 'light' | 'reservoir' | 'pump'
export type Connection = 'online' | 'offline' | 'unavailable'
export type Quality = 'good' | 'invalid' | 'missing' | 'stale'
export type SensorStatus = 'normal' | 'warning' | 'critical' | 'unavailable' | 'invalid' | 'stale' | 'empty'
export type Severity = 'info' | 'warning' | 'critical'
export type AlertCategory = 'Environment' | 'Freshness' | 'Disease' | 'Low reservoir' | 'Device connection' | 'Irrigation' | 'System'
export type RecordType = SensorId | 'freshness' | 'disease' | 'camera' | 'watering' | 'water' | 'rain-skip' | 'device' | 'system'
export type HistorySource = 'Demo sensor' | 'Live sensor' | 'Simulator' | 'Demo camera' | 'Demo analysis' | 'AI model' | 'Manual control' | 'Automation' | 'System'
export type WeatherCondition = 'Partly cloudy' | 'Light rain' | 'Thunderstorms' | 'Sunny' | 'Cloudy'
export type Scenario =
  | 'normal'
  | 'emergency'
  | 'dry'
  | 'wet'
  | 'heat'
  | 'humidity-low'
  | 'light-low'
  | 'low'
  | 'disease'
  | 'wilting'
  | 'sunny'
  | 'rain'
  | 'weather-outage'
  | 'weather-stale'
  | 'controller-off'
  | 'camera-off'
  | 'pump-off'
  | 'sensor-fault'

export interface Threshold { min: number; max: number }
export interface SensorDefinition extends Threshold { label: string; unit: string; initial: number; device: DeviceId; color: string; limit: number; floor: number; step: number }
export interface SensorReading { value: number | null; at: number | null; quality: Quality; manual: boolean }
export interface SensorSample { at: number; values: Partial<Record<SensorId, number>>; live?: boolean }
export interface Device { connection: Connection; lastSeen: number | null; liveLastSeen?: number | null; label: string }
export interface Snapshot { id: string; at: number; image: number; imageUrl?: string; filename?: string; live?: boolean }
export interface AnalysisResult { id: string; kind: 'freshness' | 'disease'; label: string; score: number | null; plantConfidence?: number; simulated?: boolean; uncertain?: boolean; imageUrl?: string; at: number; source: string; explanation: string; attention: boolean; live?: boolean }
export interface AnalysisInput { source: string; width: number; height: number; bytes: number }
export interface WeatherCoordinates { latitude: number; longitude: number; timeZone?: string }
export interface ForecastPeriod { at: number; condition: WeatherCondition; temperature: number; rainChance: number; rainfall: number }
export interface Forecast extends ForecastPeriod { location: string; updatedAt: number; humidity: number; wind: number; hourly: ForecastPeriod[]; daily: ForecastPeriod[]; timeZone?: string }
export interface Alert { id: string; key?: string; category: AlertCategory; title: string; description: string; severity: Severity; at: number; read: boolean; acknowledged: boolean; resolved?: boolean; route: string; live?: boolean }
export interface HistoryRecord { id: string; at: number; type: RecordType; value: string | number; status: string; source: HistorySource; description: string; live?: boolean; simulated?: boolean; uncertain?: boolean }
export interface IrrigationSettings { enabled: boolean; trigger: number; target: number; runtime: number; cooldown: number; cutoff: number; weatherAware: boolean; fallback: 'hold' | 'soil' }
export interface Settings {
  farm: string; crop: string; location: string; readingInterval: number; cameraInterval: number
  locationCoordinates?: WeatherCoordinates
  thresholds: Record<SensorId, Threshold>; irrigation: IrrigationSettings
  notifications: { events: boolean; warnings: boolean }; units: 'metric' | 'imperial'; demo: boolean; freshnessLabels: [string, string, string, string]
}
export interface AutomationCommand { actuator: 'pump'; action: 'start' | 'stop'; source: 'manual' | 'automatic'; requestedAt: number }
export interface ActuatorRun { startedAt: number; endsAt: number; updatedAt: number; source: AutomationCommand['source']; amount: number }
export interface LiveHardwareEvent {
  id: string
  type: 'rain-skip' | 'watering' | 'water'
  value?: string | number | null
  status?: string
  title?: string | null
  description: string
  at: number
}
export interface LiveHardwareSnapshot {
  timestamp: number
  heartbeat_timeout_sec: number
  devices: Partial<Record<DeviceId, { connection: 'online' | 'offline'; last_seen: number | null }>>
  sensors: Partial<Record<SensorId, { value: number | null; at: number }>>
  actuators: Partial<Record<'pump', { status: string; at: number }>>
  events?: LiveHardwareEvent[]
}
export interface FarmState {
  version: 1; settings: Settings; sensors: Record<SensorId, SensorReading>; devices: Record<DeviceId, Device>
  samples: SensorSample[]; snapshots: Snapshot[]; analyses: AnalysisResult[]; alerts: Alert[]; records: HistoryRecord[]
  deletedSharedSnapshotIds?: string[]
  weather: { mode: 'normal' | 'sunny' | 'rain' | 'unavailable' | 'stale'; updatedAt: number; live?: Forecast | null }
  liveHardware?: LiveHardwareSnapshot | null
  pump: ActuatorRun | null; lastWatering: number | null
  emergency: boolean; lastSensorTick: number; lastCameraTick: number; rainHold: boolean
}
export interface SafetyDecision { allowed: boolean; code: 'ready' | 'demo' | 'emergency' | 'hardware' | 'sensor' | 'reservoir' | 'active' | 'cooldown' | 'weather' | 'rain' | 'moisture'; message: string }
export interface Outcome { state: FarmState; message: string; ok: boolean }
