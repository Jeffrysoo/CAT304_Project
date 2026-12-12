import type { DeviceId, Scenario, SensorDefinition, SensorId, Settings } from '../types/farm'

export const TIMEZONE = 'Asia/Kuala_Lumpur'
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const LOCATIONS = ['Penang, Malaysia', 'Kuala Lumpur, Malaysia', 'Ipoh, Malaysia', 'Johor Bahru, Malaysia', 'Kota Kinabalu, Malaysia', 'Kuching, Sarawak']

export const SENSORS: Record<SensorId, SensorDefinition> = {
  moisture: { label: 'Soil moisture', unit: '%', initial: 42, device: 'soil', color: '#4b936d', min: 30, max: 60, floor: 0, limit: 100, step: 1 },
  temperature: { label: 'Temperature', unit: '°C', initial: 28, device: 'climate', color: '#df9667', min: 22, max: 32, floor: -20, limit: 80, step: 0.1 },
  humidity: { label: 'Air humidity', unit: '%', initial: 65, device: 'climate', color: '#67a2bf', min: 50, max: 80, floor: 0, limit: 100, step: 1 },
  light: { label: 'Light intensity', unit: 'lux', initial: 8500, device: 'light', color: '#c79432', min: 5000, max: 12000, floor: 0, limit: 200000, step: 10 },
  ph: { label: 'Soil pH', unit: 'pH', initial: 6.5, device: 'ph', color: '#9a83b6', min: 6, max: 7, floor: 0, limit: 14, step: 0.1 },
  reservoir: { label: 'Water reservoir', unit: '%', initial: 78, device: 'reservoir', color: '#568bb8', min: 25, max: 100, floor: 0, limit: 100, step: 1 },
}

export const DEVICES: Record<DeviceId, { name: string; type: string }> = {
  controller: { name: 'ESP32 main controller', type: 'Controller' }, camera: { name: 'ESP32-CAM', type: 'Camera' },
  soil: { name: 'Soil moisture sensor', type: 'Sensor' }, climate: { name: 'Temperature and humidity', type: 'Sensor' },
  light: { name: 'Light intensity sensor', type: 'Sensor' }, ph: { name: 'Soil pH sensor', type: 'Sensor' },
  reservoir: { name: 'Water reservoir sensor', type: 'Sensor' }, pump: { name: 'Water pump', type: 'Actuator' },
  dispenser: { name: 'Fertilizer dispenser', type: 'Actuator' },
}
export const deviceIds = Object.keys(DEVICES) as DeviceId[]

export const scenarioGroups: ReadonlyArray<{ title: string; items: ReadonlyArray<{ id: Scenario; label: string }> }> = [
  {
    title: 'System & Safety',
    items: [
      { id: 'normal', label: 'Normal growing conditions' },
      { id: 'emergency', label: 'Emergency stop' },
    ],
  },
  {
    title: 'Environment & Sensors',
    items: [
      { id: 'dry', label: 'Dry soil' },
      { id: 'wet', label: 'Overwatered soil' },
      { id: 'heat', label: 'High temperature' },
      { id: 'humidity-low', label: 'Low humidity' },
      { id: 'light-low', label: 'Low light intensity' },
      { id: 'ph-acidic', label: 'Acidic soil pH' },
      { id: 'low', label: 'Low water reservoir' },
    ],
  },
  {
    title: 'Plant Health',
    items: [
      { id: 'disease', label: 'Possible plant disease' },
      { id: 'wilting', label: 'Plant wilting' },
    ],
  },
  {
    title: 'Weather',
    items: [
      { id: 'rain', label: 'Rain expected' },
      { id: 'weather-outage', label: 'Forecast unavailable' },
      { id: 'weather-stale', label: 'Outdated forecast' },
    ],
  },
  {
    title: 'Devices & Faults',
    items: [
      { id: 'controller-off', label: 'ESP32 offline' },
      { id: 'camera-off', label: 'Camera offline' },
      { id: 'pump-off', label: 'Pump offline' },
      { id: 'sensor-fault', label: 'Invalid moisture sensor' },
    ],
  },
]

export const scenarios = scenarioGroups.flatMap(group => group.items)

export const ranges = [
  { value: 'hour', label: 'Last hour', span: HOUR },
  { value: 'day', label: 'Last 24 hours', span: DAY },
  { value: 'week', label: 'Last 7 days', span: 7 * DAY },
  { value: 'month', label: 'Last 30 days', span: 30 * DAY },
] as const

export type TimeRange = typeof ranges[number]['value']

export function defaultSettings(now: number): Settings {
  return {
    farm: 'Greenhouse Farm', crop: 'Leafy greens', location: LOCATIONS[0], readingInterval: 30, cameraInterval: 45,
    thresholds: Object.fromEntries(Object.entries(SENSORS).map(([id, { min, max }]) => [id, { min, max }])) as Settings['thresholds'],
    irrigation: { enabled: true, trigger: 30, target: 50, runtime: 20, cooldown: 2, cutoff: 20, weatherAware: true, fallback: 'hold' },
    fertilizer: { enabled: false, dosage: 12, schedules: [{ id: 'weekly', start: now + DAY, everyDays: 7 }] },
    notifications: { events: true, warnings: true }, units: 'metric', demo: true,
    freshnessLabels: ['Fresh', 'Slightly Wilted', 'Wilted', 'Unable to Analyze'],
  }
}
