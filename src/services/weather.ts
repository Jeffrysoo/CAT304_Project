import { DAY, HOUR } from '../data/farm'
import type { FarmState, Forecast, ForecastPeriod, Settings, WeatherCondition } from '../types/farm'

export const WEATHER_MAX_AGE = HOUR
type ForecastLocation = Pick<Settings, 'location' | 'locationCoordinates'>
export function sameForecastLocation(a: ForecastLocation, b: ForecastLocation) {
  return a.location === b.location
    && a.locationCoordinates?.latitude === b.locationCoordinates?.latitude
    && a.locationCoordinates?.longitude === b.locationCoordinates?.longitude
    && a.locationCoordinates?.timeZone === b.locationCoordinates?.timeZone
}

export interface WeatherProvider { forecast(state: FarmState): Forecast | null }
export const demoWeather: WeatherProvider = {
  forecast(state) {
    const live = state.weather.live
    if (!state.settings.demo) {
      return live && live.location === state.settings.location ? live : null
    }
    if (state.weather.mode === 'unavailable') return null
    if (live && live.location === state.settings.location && state.weather.mode !== 'rain' && state.weather.mode !== 'sunny') {
      return state.weather.mode === 'stale' ? { ...live, updatedAt: state.weather.updatedAt } : live
    }
    const sunny = state.weather.mode === 'sunny'
    const rainy = state.weather.mode === 'rain'
    const updatedAt = state.weather.updatedAt
    const base = Math.floor(updatedAt / HOUR) * HOUR
    const offset = [...state.settings.location].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 4
    const current = sunny ? 31 : rainy ? 26 : 29 + (offset % 2)
    const period = (at: number, index: number, daily: boolean): ForecastPeriod => {
      if (sunny) return { at, condition: 'Sunny', temperature: current + [0, 1, 2, 1, 0, -1, -2][index % 7], rainChance: 5, rainfall: 0 }
      const storms = rainy ? index % 4 !== 3 : daily ? index % 4 === 2 : index === 6
      const condition: WeatherCondition = storms ? index % 3 === 0 ? 'Thunderstorms' : 'Light rain' : index % 3 === 0 ? 'Sunny' : 'Partly cloudy'
      return { at, condition, temperature: current + [0, 1, 2, 1, 0, -1, -2][index % 7], rainChance: storms ? 82 - index % 4 * 5 : 15 + index % 5 * 6, rainfall: storms ? 4.6 - index % 3 : 0 }
    }
    return {
      at: updatedAt, updatedAt, location: state.settings.location, condition: sunny ? 'Sunny' : rainy ? 'Light rain' : 'Partly cloudy',
      temperature: current, humidity: sunny ? 58 : rainy ? 87 : 72, wind: sunny ? 8 : 10 + offset, rainChance: sunny ? 5 : rainy ? 85 : 20, rainfall: sunny ? 0 : rainy ? 5.2 : 0,
      hourly: Array.from({ length: 8 }, (_, index) => period(base + (index + 1) * HOUR, index, false)),
      daily: Array.from({ length: 7 }, (_, index) => period(base + index * DAY, index, true)),
    }
  },
}
export const weatherOutdated = (forecast: Forecast, now: number) => now - forecast.updatedAt > WEATHER_MAX_AGE
export const rainExpected = (forecast: Forecast) => forecast.rainChance >= 65 || forecast.hourly.slice(0, 3).some(hour => hour.rainChance >= 65 && hour.rainfall > 0)
