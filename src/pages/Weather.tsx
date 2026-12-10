import { Cloud, Droplets, FlaskConical, MapPin, Umbrella, Wind } from 'lucide-react'
import { weatherIcons } from '../components/FarmCards'
import { Button, EmptyState, PageHeading, Panel, StatusBadge } from '../components/kit'
import { LOCATIONS } from '../data/farm'
import { useFarm } from '../hooks/useFarm'
import { changeSettings, setWeather } from '../services/farm'
import { irrigationDecision } from '../services/irrigation'
import { weatherOutdated } from '../services/weather'
import { dateText, rainfall, temperature, wind } from '../utils/format'

export function Weather() {
  const { state, now, provider, change } = useFarm()
  const forecast = provider.weather.forecast(state)
  const outdated = !!forecast && weatherOutdated(forecast, now)
  const Icon = forecast ? weatherIcons[forecast.condition] : Cloud
  const units = state.settings.units
  return <>
    <PageHeading title="Weather" description="Plan around local conditions and the simulated rain forecast." action={
      <label className="farm-select weather-location"><MapPin size={18} /><span className="sr-only">Forecast location</span><select value={state.settings.location} onChange={event => {
        const location = event.target.value
        change((farm, at) => changeSettings(farm, { ...farm.settings, location }, at), 'Weather location updated.')
      }}>{LOCATIONS.map(location => <option key={location}>{location}</option>)}</select></label>
    } />
    <section className="weather-hero">
      <div><p><MapPin size={17} />{state.settings.location}</p><h2>{forecast ? temperature(forecast.temperature, units) : '—'}</h2><strong>{forecast?.condition ?? 'Forecast unavailable'}</strong><span>{forecast ? `Updated ${dateText(forecast.updatedAt)} MYT` : 'No forecast data available'}</span></div>
      <Icon size={116} strokeWidth={1.05} aria-hidden="true" /><StatusBadge tone={outdated ? 'warning' : forecast ? 'normal' : 'unavailable'}>{outdated ? 'Outdated demo forecast' : forecast ? 'Simulated forecast' : 'Unavailable'}</StatusBadge>
    </section>
    <div className="grid-two section-block">
      <Panel title="Current conditions">{forecast ? <dl className="weather-metrics">
        <div><Droplets size={19} /><dt>Humidity</dt><dd>{forecast.humidity}%</dd></div><div><Umbrella size={19} /><dt>Rain probability</dt><dd>{forecast.rainChance}%</dd></div>
        <div><Cloud size={19} /><dt>Expected rainfall</dt><dd>{rainfall(forecast.rainfall, units)}</dd></div><div><Wind size={19} /><dt>Wind speed</dt><dd>{wind(forecast.wind, units)}</dd></div>
      </dl> : <EmptyState title="Weather data unavailable" icon={Cloud} />}</Panel>
      <Panel title="Irrigation recommendation" subtitle={`Soil moisture trigger ${state.settings.irrigation.trigger}%`}>
        <div className="decision-box"><p>{irrigationDecision(state, now)}</p></div>
        {(!forecast || outdated) && <p className="notice notice--warning">{state.settings.irrigation.weatherAware ? (state.settings.irrigation.fallback === 'hold' ? 'Fallback pauses automatic watering until the forecast is current.' : 'Fallback uses validated soil readings and the usual safety checks.') : 'Weather-aware watering is disabled in irrigation settings.'}</p>}
      </Panel>
    </div>
    <Panel title="Hourly forecast" subtitle="The next eight hours" className="section-block">{forecast ? <div className="hour-grid">{forecast.hourly.map(hour => {
      const HourIcon = weatherIcons[hour.condition]
      return <div key={hour.at}><small>{dateText(hour.at, { hour: 'numeric' })}</small><HourIcon size={27} aria-label={hour.condition} /><strong>{temperature(hour.temperature, units)}</strong><span>{hour.rainChance}% rain</span></div>
    })}</div> : <EmptyState title="No hourly forecast" icon={Cloud} />}</Panel>
    <Panel title="Seven-day forecast" className="section-block">{forecast ? <ul className="forecast-list">{forecast.daily.map((day, index) => {
      const DayIcon = weatherIcons[day.condition]
      return <li key={day.at}><strong>{index === 0 ? 'Today' : dateText(day.at, { weekday: 'long' })}</strong><span><DayIcon size={22} />{day.condition}</span><span>{day.rainChance}% rain</span><span>{rainfall(day.rainfall, units)}</span><strong>{temperature(day.temperature, units)}</strong></li>
    })}</ul> : <EmptyState title="No seven-day forecast" icon={Cloud} />}</Panel>
    <Panel title="Forecast simulator" subtitle="Test weather-dependent watering behaviour." className="section-block demo-panel" action={<span className="soft-icon"><FlaskConical size={18} /></span>}>
      <div className="button-row">{([{ mode: 'normal', label: 'Normal forecast' }, { mode: 'rain', label: 'Rain expected' }, { mode: 'unavailable', label: 'Forecast unavailable' }, { mode: 'stale', label: 'Outdated forecast' }] as const).map(item => <Button key={item.mode} aria-pressed={state.weather.mode === item.mode} disabled={!state.settings.demo} onClick={() => change((farm, at) => setWeather(farm, item.mode, at), item.label + ' applied.')}>{item.label}</Button>)}</div>
    </Panel>
  </>
}
