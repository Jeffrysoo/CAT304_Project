const API_URL = process.env.DISEASE_API_URL ?? 'http://127.0.0.1:8000'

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
  }

  try {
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
