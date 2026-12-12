import { TIMEZONE } from '../data/farm'
import type { Forecast, ForecastPeriod, WeatherCondition, WeatherCoordinates } from '../types/farm'

const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast'
const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search'

export const LOCATION_COORDS: Record<string, { lat: number; lon: number }> = {
  'Penang, Malaysia': { lat: 5.4141, lon: 100.3288 },
  'Kuala Lumpur, Malaysia': { lat: 3.139, lon: 101.6869 },
  'Ipoh, Malaysia': { lat: 4.5975, lon: 101.0901 },
  'Johor Bahru, Malaysia': { lat: 1.4927, lon: 103.7414 },
  'Kota Kinabalu, Malaysia': { lat: 5.9804, lon: 116.0735 },
  'Kuching, Sarawak': { lat: 1.5533, lon: 110.3592 },
}

export interface WeatherLocationMatch {
  id: number
  label: string
  coordinates: WeatherCoordinates
}

interface GeocodingResult {
  id: number
  name: string
  latitude: number
  longitude: number
  admin1?: string
  admin2?: string
  country?: string
  timezone?: string
}

export async function searchWeatherLocations(query: string, signal?: AbortSignal): Promise<WeatherLocationMatch[]> {
  const name = query.trim()
  if (name.length < 2) return []

  const params = new URLSearchParams({ name, count: '8', language: 'en' })
  const res = await fetch(`${GEOCODING_URL}?${params}`, { signal })
  if (!res.ok) throw new Error(`Open-Meteo location search error (${res.status})`)

  const { results = [] } = await res.json() as { results?: GeocodingResult[] }
  return results
    .filter(place => place.name && Number.isFinite(place.latitude) && Number.isFinite(place.longitude))
    .map(place => ({
      id: place.id,
      label: [...new Set([place.name, place.admin2, place.admin1, place.country].filter(Boolean))].join(', '),
      coordinates: { latitude: place.latitude, longitude: place.longitude, timeZone: place.timezone },
    }))
}

export function wmoToCondition(code: number): WeatherCondition {
  if (code === 0) return 'Sunny'
  if (code === 1 || code === 2) return 'Partly cloudy'
  if (code === 3 || code === 45 || code === 48) return 'Cloudy'
  if (code >= 95) return 'Thunderstorms'
  if (code >= 51 && code <= 86) return 'Light rain'
  return 'Partly cloudy'
}

interface OpenMeteoResponse {
  timezone?: string
  current?: {
    time?: number
    temperature_2m?: number
    relative_humidity_2m?: number
    precipitation?: number
    weather_code?: number
    wind_speed_10m?: number
  }
  hourly?: {
    time?: number[]
    temperature_2m?: number[]
    precipitation_probability?: number[]
    precipitation?: number[]
    weather_code?: number[]
  }
  daily?: {
    time?: number[]
    weather_code?: number[]
    temperature_2m_max?: number[]
    precipitation_probability_max?: number[]
    precipitation_sum?: number[]
  }
}

export async function fetchLiveForecast(location: string, now: number, signal?: AbortSignal, coordinates?: WeatherCoordinates): Promise<Forecast> {
  const preset = LOCATION_COORDS[location]
  const latitude = coordinates?.latitude ?? preset?.lat
  const longitude = coordinates?.longitude ?? preset?.lon
  if (latitude === undefined || longitude === undefined) throw new Error('Weather location coordinates are unavailable.')
  const timeZone = coordinates ? coordinates.timeZone ?? 'auto' : TIMEZONE
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m',
    hourly: 'temperature_2m,precipitation_probability,precipitation,weather_code',
    daily: 'weather_code,temperature_2m_max,precipitation_probability_max,precipitation_sum',
    timeformat: 'unixtime',
    timezone: timeZone,
    forecast_days: '7',
  })

  const res = await fetch(`${OPEN_METEO_URL}?${params.toString()}`, { signal })
  if (!res.ok) {
    throw new Error(`Open-Meteo API error (${res.status})`)
  }
  const data = (await res.json()) as OpenMeteoResponse

  const hourlyTimes = data.hourly?.time ?? []
  const startIdx = Math.max(0, hourlyTimes.findIndex(ts => ts * 1000 >= now))
  const hourly: ForecastPeriod[] = hourlyTimes.slice(startIdx, startIdx + 8).map((ts, offset) => {
    const idx = startIdx + offset
    return {
      at: ts * 1000,
      condition: wmoToCondition(data.hourly?.weather_code?.[idx] ?? 1),
      temperature: Math.round(data.hourly?.temperature_2m?.[idx] ?? 29),
      rainChance: Math.round(data.hourly?.precipitation_probability?.[idx] ?? 0),
      rainfall: Number((data.hourly?.precipitation?.[idx] ?? 0).toFixed(1)),
    }
  })

  const dailyTimes = data.daily?.time ?? []
  const daily: ForecastPeriod[] = dailyTimes.slice(0, 7).map((ts, idx) => ({
    at: ts * 1000,
    condition: wmoToCondition(data.daily?.weather_code?.[idx] ?? 1),
    temperature: Math.round(data.daily?.temperature_2m_max?.[idx] ?? 30),
    rainChance: Math.round(data.daily?.precipitation_probability_max?.[idx] ?? 0),
    rainfall: Number((data.daily?.precipitation_sum?.[idx] ?? 0).toFixed(1)),
  }))

  const current = data.current
  return {
    at: now,
    updatedAt: now,
    location,
    timeZone: data.timezone ?? (timeZone === 'auto' ? undefined : timeZone),
    condition: wmoToCondition(current?.weather_code ?? (hourly[0]?.condition === 'Sunny' ? 0 : 1)),
    temperature: Math.round(current?.temperature_2m ?? hourly[0]?.temperature ?? 29),
    humidity: Math.round(current?.relative_humidity_2m ?? 72),
    wind: Math.round(current?.wind_speed_10m ?? 10),
    rainChance: hourly[0]?.rainChance ?? daily[0]?.rainChance ?? 0,
    rainfall: Number((current?.precipitation ?? hourly[0]?.rainfall ?? 0).toFixed(1)),
    hourly,
    daily,
  }
}
