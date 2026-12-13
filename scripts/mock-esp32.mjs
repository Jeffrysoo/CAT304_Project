const API_URL = process.env.DISEASE_API_URL ?? 'http://127.0.0.1:8000'

function evaluateRainDecision(configRes) {
  const cfg = configRes?.config
  if (!cfg?.irrigation) return 'no config synced yet'
  if (!cfg.irrigation.enabled) return 'auto irrigation disabled'
  if (!cfg.irrigation.weather_aware) return 'weather-aware disabled (using soil only)'

  const weather = cfg.weather
  const stale = !weather?.available || (configRes.server_time_ms - weather.updated_at) > weather.max_age_ms
  if (stale) {
    return cfg.irrigation.fallback === 'soil'
      ? 'weather unavailable/stale -> fallback: soil'
      : 'weather unavailable/stale -> holding irrigation'
  }
  const rainExpected = Boolean(
    weather.rain_expected ||
    weather.rain_chance >= 65 ||
    (weather.next_3h_max_rain_chance >= 65 && weather.next_3h_rainfall_mm > 0),
  )
  return rainExpected
    ? `rain expected (${weather.rain_chance}% now, ${weather.next_3h_max_rain_chance}% 3h) -> postponing`
    : `clear to irrigate if moisture < ${cfg.irrigation.trigger}%`
}

async function sendTelemetry() {
  const payload = {
    device_id: 'controller',
    devices_online: ['controller', 'camera', 'soil', 'climate', 'light', 'ph', 'reservoir', 'pump', 'dispenser'],
    sensors: {
      moisture: 44.5,
      temperature: 28.4,
      humidity: 66,
      light: 8600,
      ph: 6.5,
      reservoir: 77,
    },
    actuators: {
      pump: 'idle',
      dispenser: 'idle',
    },
    events: [],
  }

  try {
    const cfgRes = await fetch(`${API_URL}/config`)
    if (cfgRes.ok) {
      const cfgData = await cfgRes.json()
      console.log(`[mock-esp32] Config decision: ${evaluateRainDecision(cfgData)}`)
    }

    const res = await fetch(`${API_URL}/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!res.ok) {
      console.error(`[mock-esp32] POST /telemetry failed (${res.status})`)
      return
    }
    const data = await res.json()
    console.log(`[mock-esp32] Sent telemetry (pending commands: ${data.pending_commands})`)

    if (data.pending_commands > 0) {
      const cmdRes = await fetch(`${API_URL}/commands`)
      if (cmdRes.ok) {
        const { commands } = await cmdRes.json()
        for (const cmd of commands) {
          console.log(`[mock-esp32] Received command:`, cmd)
        }
      }
    }
  } catch (err) {
    console.error(`[mock-esp32] Connection error:`, err instanceof Error ? err.message : err)
  }
}

console.log(`[mock-esp32] Starting mock ESP32 telemetry loop -> ${API_URL}`)
void sendTelemetry()
const timer = setInterval(() => {
  void sendTelemetry()
}, 5000)

process.on('SIGINT', () => {
  clearInterval(timer)
  console.log('\n[mock-esp32] Stopped.')
  process.exit(0)
})
