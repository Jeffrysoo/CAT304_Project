import { Cloud, CloudDrizzle, CloudLightning, CloudSun, Leaf, Sun, Waves, type LucideIcon } from 'lucide-react'
import type { FarmState, WeatherCondition } from '../types/farm'
import { demoWeather, weatherOutdated } from '../services/weather'
import { getReading } from '../services/sensors'
import { numberText, since, temperature } from '../utils/format'
import { ActionLink, EmptyState, Panel, StatusBadge } from './kit'

export const weatherIcons: Record<WeatherCondition, LucideIcon> = {
  'Partly cloudy': CloudSun, 'Light rain': CloudDrizzle, Thunderstorms: CloudLightning, Sunny: Sun,
  Cloudy: Cloud,
}

export function WeatherCard({ state, now }: { state: FarmState; now: number }) {
  const forecast = demoWeather.forecast(state)
  const Icon = forecast ? weatherIcons[forecast.condition] : Cloud
  return <Panel title="Local Weather" subtitle={state.settings.location} action={<ActionLink to="/weather">Forecast</ActionLink>}>
    {forecast ? <><div className="weather-mini"><span className="weather-symbol"><Icon size={36} strokeWidth={1.5} /></span><div><strong>{temperature(forecast.temperature, state.settings.units)}</strong><p>{forecast.condition}</p></div><div className="weather-mini-meta"><strong>{forecast.rainChance}%</strong><small>Rain chance</small></div></div><p className="muted">{weatherOutdated(forecast, now) ? 'Outdated forecast' : 'Updated ' + since(forecast.updatedAt, now).toLowerCase()} · Simulated</p></> : <EmptyState title="Forecast unavailable" icon={Cloud} />}
  </Panel>
}

export function WaterLevelIndicator({ value }: { value: number | null }) {
  return <div className="water-level"><span className="water-tank" aria-hidden="true"><span style={{ height: `${value ?? 0}%` }}><Waves size={30} /></span></span><div><strong>{value === null ? '—' : `${numberText(value, 0)}%`}</strong><p>{value === null ? 'Level unavailable' : 'Reservoir remaining'}</p></div></div>
}

export function PlantHealthCard({ state }: { state: FarmState }) {
  const freshness = state.analyses.find(result => result.kind === 'freshness')
  const disease = state.analyses.find(result => result.kind === 'disease')
  const hasAiDisease = disease?.source.startsWith('AI model')
  return <Panel title="Plant Health Summary" subtitle={hasAiDisease ? 'AI disease model & demo freshness' : 'Simulated image analysis'} action={<ActionLink to="/plant-health">View results</ActionLink>}>
    <div className="health-list">
      {[{ label: 'Freshness', result: freshness }, { label: 'Disease detection', result: disease }].map(({ label, result }) =>
        <div key={label}><span className="soft-icon"><Leaf size={17} /></span><strong>{label}</strong><StatusBadge tone={result?.attention ? 'warning' : result?.score != null ? 'normal' : 'unavailable'}>{result?.label ?? 'No results'}</StatusBadge></div>
      )}
    </div>
  </Panel>
}

export function ReservoirCard({ state, now }: { state: FarmState; now: number }) {
  return <Panel title="Water Reservoir" subtitle={`Safety cutoff at ${state.settings.irrigation.cutoff}%`} action={<ActionLink to="/automation">Controls</ActionLink>}><WaterLevelIndicator value={getReading(state, 'reservoir', now)} /></Panel>
}
