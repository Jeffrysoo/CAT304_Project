import type { Forecast, ForecastPeriod, WeatherCondition } from '../types/farm'

const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast'

export const LOCATION_COORDS: Record<string, { lat: number; lon: number }> = {
  'Penang, Malaysia': { lat: 5.4141, lon: 100.3288 },
  'Kuala Lumpur, Malaysia': { lat: 3.139, lon: 101.6869 },
  'Ipoh, Malaysia': { lat: 4.5975, lon: 101.0901 },
  'Johor Bahru, Malaysia': { lat: 1.4927, lon: 103.7414 },
  'Kota Kinabalu, Malaysia': { lat: 5.9804, lon: 116.0735 },
  'Kuching, Sarawak': { lat: 1.5533, lon: 110.3592 },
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

export async function fetchLiveForecast(location: string, now: number, signal?: AbortSignal): Promise<Forecast> {
  const coords = LOCATION_COORDS[location] ?? LOCATION_COORDS['Penang, Malaysia']
  const params = new URLSearchParams({
    latitude: String(coords.lat),
    longitude: String(coords.lon),
    current: 'temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m',
    hourly: 'temperature_2m,precipitation_probability,precipitation,weather_code',
    daily: 'weather_code,temperature_2m_max,precipitation_probability_max,precipitation_sum',
    timeformat: 'unixtime',
    timezone: 'Asia/Kuala_Lumpur',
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
