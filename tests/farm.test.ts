import './twoPlantDemo.test'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DAY, MINUTE } from '../src/data/farm'
import { analyze, applyAnalysisResults } from '../src/services/analysis'
import { addLiveSnapshot, cameraOnline, captureLiveCameraSnapshot, demoCamera, isSnapshotDeleted, removeSnapshot } from '../src/services/camera'
import { deviceConnection } from '../src/services/devices'
import { applyLiveHardware, buildHardwareConfig, hasOnlineLiveDevice, isFreshLiveSnapshot, sendEmergencyStop, snapshotFromSensorSample } from '../src/services/hardwareApi'
import { detectNewCapture, getSnapshotImageAsset, predictImageWithApi, predictSnapshotWithApi } from '../src/services/diseaseApi'
import { changeSettings, createFarm, demoImageInput, restartFarm, runScenario, selectVisibleFarmState, setAlertStatus, setEmergency, setWeather, simulateSensor, tickFarm, updateDevice } from '../src/services/farm'
import { makeCsv } from '../src/services/history'
import { freshnessPixels } from '../src/services/freshnessPixels'
import { actuatorState } from '../src/services/safety'
import { demoActuators } from '../src/services/provider'
import { mergeAlert } from '../src/services/notifications'
import { displayedSensorReading, getReading, sensorStatus, withSensorHistoryFallback } from '../src/services/sensors'
import { demoWeather } from '../src/services/weather'
import { fetchLiveForecast, searchWeatherLocations, wmoToCondition } from '../src/services/weatherApi'
import type { FarmState } from '../src/types/farm'

const start = Date.parse('2026-12-10T02:30:00Z')
const dry = (state: FarmState, at = start) => simulateSensor(state, 'moisture', 'value', at, 19)
const command = (state: FarmState, at: number, action: 'start' | 'stop' = 'start') =>
  demoActuators.execute(state, { actuator: 'pump', action, source: 'manual', requestedAt: at })

test('sensor warnings are shared, deduplicated until the condition clears and independently acknowledged', () => {
  let farm = dry(createFarm(start))
  assert.equal(getReading(farm, 'moisture', start), 19)
  assert.equal(farm.samples.at(-1)?.values.moisture, 19)
  const first = farm.alerts.find(alert => alert.key === 'sensor-moisture-low')
  assert.ok(first)
  farm = setAlertStatus(dry(farm, start + 1000), first.id, true)
  assert.equal(farm.alerts.filter(alert => alert.key === first.key).length, 1)
  assert.ok(farm.alerts.find(alert => alert.id === first.id)?.acknowledged)
  farm = simulateSensor(farm, 'moisture', 'auto', start + 2000)
  assert.ok(farm.alerts.find(alert => alert.id === first.id)?.resolved)
  farm = dry(farm, start + 3000)
  assert.equal(farm.alerts.filter(alert => alert.key === first.key).length, 2)
})

test('dry soil triggers irrigation, gains moisture, uses reservoir water and respects timeout and cooldown', () => {
  let farm = tickFarm(dry(createFarm(start)), start + 1000)
  const run = farm.pump
  assert.ok(run)
  farm = tickFarm(farm, start + 6000)
  assert.ok(Number(farm.sensors.moisture.value) > 19)
  assert.ok(Number(farm.sensors.reservoir.value) < 78)
  farm = tickFarm(farm, run.endsAt + 50)
  assert.equal(farm.pump, null)
  assert.ok(farm.records.find(row => row.type === 'watering' && row.description.includes('Maximum pump runtime')))
  assert.ok(farm.records.find(row => row.type === 'water' && row.at > start && Number(row.value) > 0))
  assert.equal(command(farm, run.endsAt + 100).ok, false)
})

test('rain delays automatic irrigation once per opportunity and the dry scenario resumes after the forecast changes', () => {
  let farm = setWeather(dry(createFarm(start)), 'rain', start)
  farm = tickFarm(tickFarm(farm, start + 1000), start + 2000)
  assert.equal(farm.pump, null)
  assert.equal(farm.records.filter(row => row.type === 'rain-skip').length, 1)
  assert.ok(command(farm, start + 2000).ok)
  farm = tickFarm(setWeather(farm, 'normal', start + 3000), start + 4000)
  assert.equal(farm.pump?.source, 'automatic')
})

test('weather outages and outdated forecasts hold automatic irrigation by default', () => {
  for (const weather of ['unavailable', 'stale'] as const) {
    let farm = setWeather(dry(createFarm(start)), weather, start)
    assert.equal(tickFarm(farm, start + 1000).pump, null)
    farm = changeSettings(farm, { ...farm.settings, irrigation: { ...farm.settings.irrigation, fallback: 'soil' } }, start)
    assert.ok(tickFarm(farm, start + 1000).pump)
  }
})

test('reservoir cutoff blocks new commands and ends an active run at the cutoff', () => {
  const farm = createFarm(start)
  const low = simulateSensor(dry(farm), 'reservoir', 'value', start, 12)
  assert.equal(command(low, start).ok, false)
  assert.equal(tickFarm(low, start + 1000).pump, null)
  assert.equal(sensorStatus(low, 'reservoir', start), 'critical')
  let running = simulateSensor(farm, 'reservoir', 'value', start, 20.5)
  running = command(running, start).state
  assert.ok(running.pump)
  running = tickFarm(running, start + 2000)
  assert.equal(running.pump, null)
  assert.equal(running.sensors.reservoir.value, 20)
})

test('disconnection aborts watering, blocks starts, leaves stop requests available and distinguishes zero', () => {
  const farm = command(createFarm(start), start).state
  assert.ok(farm.pump)
  const offline = updateDevice(farm, 'controller', 'offline', start + 1000)
  assert.equal(offline.pump, null)
  assert.equal(actuatorState(offline, 'pump'), 'Offline')
  assert.equal(getReading(offline, 'moisture', start + 1000), null)
  assert.equal(command(offline, start + 1000).ok, false)
  const stop = command(offline, start + 2000, 'stop')
  assert.ok(stop.ok)
  assert.match(stop.message, /unavailable/)
  const zero = simulateSensor(createFarm(start), 'moisture', 'value', start, 0)
  assert.equal(getReading(zero, 'moisture', start), 0)
})

test('invalid, stale and missing safety readings block the pump but not stop requests', () => {
  for (const mode of ['invalid', 'stale', 'missing'] as const) {
    const farm = simulateSensor(createFarm(start), 'moisture', mode, start)
    assert.equal(sensorStatus(farm, 'moisture', start), mode === 'missing' ? 'empty' : mode)
    assert.equal(command(farm, start).ok, false)
    assert.ok(command(farm, start, 'stop').ok)
  }
  assert.equal(command(createFarm(start), start + 3 * MINUTE).ok, false)
})

test('emergency stop and startup leave equipment off', () => {
  const running = command(createFarm(start), start).state
  const stopped = setEmergency(running, true, start + 1000)
  assert.equal(stopped.pump, null)
  assert.equal(command(stopped, start + 1000).ok, false)
  assert.equal(restartFarm(running, start + 1000).pump, null)
  assert.ok(command(restartFarm(running, start + 1000), start + 1000, 'stop').ok)
})

test('camera disconnection is respected, captures are periodic and demo analysis can only add diagnostics', () => {
  let farm = createFarm(start)
  const offline = updateDevice(farm, 'camera', 'offline', start)
  assert.equal(demoCamera.capture(offline, start).ok, false)
  assert.equal(tickFarm(offline, start + DAY).snapshots.length, offline.snapshots.length)
  farm = tickFarm(farm, start + 46 * MINUTE)
  assert.equal(farm.snapshots.length, 4)
  farm = analyze(farm, demoImageInput, start + 46 * MINUTE + 1, 'possible')
  assert.equal(farm.analyses.find(result => result.kind === 'disease')?.label, 'Possible Disease')
  assert.ok(farm.alerts.some(alert => alert.category === 'Disease'))
  assert.equal(farm.pump, null)
  assert.equal(analyze(farm, { ...demoImageInput, width: 50 }, start + 46 * MINUTE + 2).analyses[0].label, 'Unable to Analyze')
})

test('createFarm populates disease history and restartFarm backfills legacy single-entry state', () => {
  const fresh = createFarm(start)
  const disease = fresh.analyses.filter(item => item.kind === 'disease')
  assert.equal(disease.length, 7)
  assert.equal(disease[0].label, 'Healthy')
  assert.ok(disease.slice(1).some(item => item.attention))

  const legacy: FarmState = {
    ...fresh,
    analyses: [
      { id: 'user-capture', kind: 'disease', label: 'Tomato · Healthy', score: 97, at: start, source: 'AI model · demo-camera.webp', explanation: 'Healthy', attention: false },
      ...fresh.analyses.filter(item => item.kind !== 'disease' || item.id === 'seed-disease'),
    ],
  }
  const migrated = restartFarm(legacy, start + 1000)
  assert.equal(migrated.analyses.filter(item => item.kind === 'disease').length, 8)
  assert.equal(restartFarm(migrated, start + 2000).analyses.filter(item => item.kind === 'disease').length, 8)
})

test('CSV preserves quotes, row boundaries, values and spreadsheet-safe text', () => {
  const csv = makeCsv([{ id: '1', at: start, type: 'temperature', value: 26.5, status: 'Recorded', source: 'Demo sensor', description: '=Some "text", here' }])
  assert.match(csv, /Date and time \(MYT\)/)
  assert.ok(csv.includes('"Temperature","26.5"'))
  assert.ok(csv.includes(`"'=Some ""text"", here"`))
})

test('new manual and automated camera captures are detected while seeded snapshots are ignored', () => {
  const initial = createFarm(start)
  assert.equal(detectNewCapture(undefined, initial), null)
  assert.equal(detectNewCapture(initial.snapshots[0]?.id, initial), null)

  const manual = demoCamera.capture(initial, start + 1000, 'Manual control').state
  const manualCapture = detectNewCapture(initial.snapshots[0]?.id, manual)
  assert.ok(manualCapture)
  assert.equal(manualCapture.id, manual.snapshots[0].id)
  assert.equal(detectNewCapture(manualCapture.id, manual), null)

  const automated = tickFarm(manual, start + 46 * MINUTE)
  const autoCapture = detectNewCapture(manual.snapshots[0]?.id, automated)
  assert.ok(autoCapture)
  assert.equal(autoCapture.id, automated.snapshots[0].id)
  assert.equal(getSnapshotImageAsset({ image: 0 }).filename, 'demo-camera.webp')
  assert.equal(getSnapshotImageAsset({ image: 1 }).filename, 'botanical-hero.webp')
})

test('predictSnapshotWithApi sends captured snapshot image to freshness and disease models and stores results', async () => {
  const originalFetch = globalThis.fetch
  const calls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    calls.push(url)
    if (url.endsWith('.webp')) {
      return new Response(new Blob(['webp-bytes'], { type: 'image/webp' }), { status: 200 })
    }
    if (url.endsWith('/freshness/predict')) {
      return new Response(JSON.stringify({ label: 'Wilting', confidence: 0.87 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({
      status: 'ok',
      prediction: { raw: 'Tomato___Early_blight', crop: 'Tomato', condition: 'Early blight', healthy: false, confidence: 0.91 },
      inference_ms: 42,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch

  try {
    const farm = demoCamera.capture(createFarm(start), start + 1000, 'Automation').state
    const results = await predictSnapshotWithApi(farm.snapshots[0], start + 1500)
    assert.equal(calls.length, 3)
    assert.ok(calls[0].endsWith('/media/botanical-hero.webp'))
    assert.ok(calls.some(url => url.endsWith('/freshness/predict')))
    assert.ok(calls.some(url => url.endsWith('/predict')))

    const freshnessResult = results.find(item => item.kind === 'freshness')
    const diseaseResult = results.find(item => item.kind === 'disease')
    assert.ok(freshnessResult)
    assert.equal(freshnessResult.label, 'Wilting')
    assert.equal(freshnessResult.score, 87)
    assert.equal(freshnessResult.attention, true)
    assert.equal(freshnessResult.source, 'AI model · botanical-hero.webp')

    assert.ok(diseaseResult)
    assert.equal(diseaseResult.label, 'Tomato · Early blight')
    assert.equal(diseaseResult.score, 91)
    assert.equal(diseaseResult.attention, true)
    assert.equal(diseaseResult.source, 'AI model · botanical-hero.webp')

    const updated = applyAnalysisResults(farm, results, start + 1500, 'AI model')
    assert.equal(updated.analyses.find(item => item.kind === 'freshness')?.label, 'Wilting')
    assert.equal(updated.analyses.find(item => item.kind === 'disease')?.label, 'Tomato · Early blight')
    assert.ok(updated.records.some(row => row.type === 'freshness' && row.source === 'AI model'))
    assert.ok(updated.records.some(row => row.type === 'disease' && row.source === 'AI model'))
    assert.ok(updated.alerts.some(alert => alert.category === 'Freshness'))
    assert.ok(updated.alerts.some(alert => alert.category === 'Disease'))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('freshness preprocessing matches Pillow center crops, scaling and 8-bit rounding', () => {
  // ImageOps.fit(rgb, (3, 3), method=Image.Resampling.BILINEAR) on the same RGB pattern.
  const cases = [
    [5, 4, [110,157,173,114,110,127,115,162,101,106,153,149,158,120,82,91,138,134,138,77,124,142,129,125,174,113,129]],
    [4, 7, [93,140,156,103,150,146,113,88,135,135,152,79,125,151,112,114,148,145,136,75,122,147,117,164,156,158,133]],
    [2, 3, [22,69,116,93,140,144,163,210,171,39,86,133,110,157,76,180,227,18,56,103,150,127,174,93,197,244,35]],
  ] as const
  for (const [width, height, expected] of cases) {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      for (let c = 0; c < 3; c++) data[i * 4 + c] = ((i * 3 + c) * 47 + 13) % 256
      data[i * 4 + 3] = 255
    }
    const rgb = freshnessPixels(width, height, 3, (top, count) =>
      data.subarray(top * width * 4, (top + count) * width * 4))
    assert.deepEqual([...rgb], expected)
  }
})

test('predictImageWithApi runs freshness and disease models for uploaded images and handles partial failure', async () => {
  const originalFetch = globalThis.fetch
  const blob = new Blob(['img-bytes'], { type: 'image/jpeg' })

  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/freshness/predict')) {
        return new Response(JSON.stringify({ label: 'Fresh', confidence: 0.94 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({
        status: 'ok',
        prediction: { raw: 'Tomato___healthy', crop: 'Tomato', condition: 'healthy', healthy: true, confidence: 0.96 },
        inference_ms: 35,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    const both = await predictImageWithApi(blob, 'leaf.jpg', start)
    assert.equal(both.length, 2)
    assert.equal(both.find(item => item.kind === 'freshness')?.label, 'Fresh')
    assert.match(both.find(item => item.kind === 'freshness')!.explanation, /Backend \(Keras\)/)
    assert.equal(both.find(item => item.kind === 'disease')?.label, 'Tomato · Healthy')

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/freshness/predict')) {
        return new Response(JSON.stringify({ detail: 'Unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({
        status: 'ok',
        prediction: { raw: 'Tomato___healthy', crop: 'Tomato', condition: 'healthy', healthy: true, confidence: 0.96 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    const partial = await predictImageWithApi(blob, 'leaf.jpg', start + 1000)
    assert.equal(partial.length, 1)
    assert.equal(partial[0].kind, 'disease')

    globalThis.fetch = (async () => new Response(JSON.stringify({ detail: 'Offline' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch

    await assert.rejects(() => predictImageWithApi(blob, 'leaf.jpg', start + 2000))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('fetchLiveForecast parses Open-Meteo response and demoWeather honors simulator overrides', async () => {
  assert.equal(wmoToCondition(0), 'Sunny')
  assert.equal(wmoToCondition(2), 'Partly cloudy')
  assert.equal(wmoToCondition(45), 'Cloudy')
  assert.equal(wmoToCondition(63), 'Light rain')
  assert.equal(wmoToCondition(95), 'Thunderstorms')

  const originalFetch = globalThis.fetch
  const startSec = Math.floor(start / 1000)
  globalThis.fetch = (async () => new Response(JSON.stringify({
    current: { temperature_2m: 31.4, relative_humidity_2m: 76, precipitation: 0.4, weather_code: 2, wind_speed_10m: 14.2 },
    hourly: {
      time: Array.from({ length: 10 }, (_, i) => startSec + i * 3600),
      temperature_2m: Array.from({ length: 10 }, (_, i) => 30 + (i % 3)),
      precipitation_probability: Array.from({ length: 10 }, (_, i) => 10 + i * 5),
      precipitation: Array.from({ length: 10 }, () => 0.2),
      weather_code: Array.from({ length: 10 }, () => 1),
    },
    daily: {
      time: Array.from({ length: 7 }, (_, i) => startSec + i * 86400),
      weather_code: [0, 61, 95, 2, 3, 1, 0],
      temperature_2m_max: [32, 29, 28, 31, 30, 32, 33],
      precipitation_probability_max: [15, 80, 90, 20, 30, 10, 5],
      precipitation_sum: [0, 8.4, 15.2, 0, 1.1, 0, 0],
    },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch

  try {
    const farm = createFarm(start)
    const live = await fetchLiveForecast('Penang, Malaysia', start)
    assert.equal(live.location, 'Penang, Malaysia')
    assert.equal(live.condition, 'Partly cloudy')
    assert.equal(live.temperature, 31)
    assert.equal(live.humidity, 76)
    assert.equal(live.wind, 14)
    assert.equal(live.hourly.length, 8)
    assert.equal(live.daily.length, 7)
    assert.equal(live.daily[2].condition, 'Thunderstorms')

    const withLive: FarmState = { ...farm, weather: { ...farm.weather, live, updatedAt: start } }
    assert.equal(demoWeather.forecast(withLive)?.temperature, 31)
    assert.equal(demoWeather.forecast(setWeather(withLive, 'rain', start))?.condition, 'Light rain')
    assert.equal(demoWeather.forecast(setWeather(withLive, 'unavailable', start)), null)
    const stale = setWeather(withLive, 'stale', start)
    assert.ok(demoWeather.forecast(stale)!.updatedAt < start)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('searched weather locations use their own coordinates and invalidate old forecasts', async t => {
  const request = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input))
    if (url.hostname === 'geocoding-api.open-meteo.com') {
      assert.equal(url.searchParams.get('name'), 'Berlin')
      return Response.json({ results: [{
        id: 2950159, name: 'Berlin', admin1: 'Berlin', country: 'Germany',
        latitude: 52.52, longitude: 13.41, timezone: 'Europe/Berlin',
      }] })
    }
    assert.equal(url.hostname, 'api.open-meteo.com')
    assert.equal(url.searchParams.get('latitude'), '52.52')
    assert.equal(url.searchParams.get('longitude'), '13.41')
    assert.equal(url.searchParams.get('timezone'), 'Europe/Berlin')
    return Response.json({ current: { temperature_2m: 7 } })
  })

  assert.deepEqual(await searchWeatherLocations(' B '), [])
  assert.equal(request.mock.callCount(), 0)
  const [match] = await searchWeatherLocations(' Berlin ')
  assert.equal(match.label, 'Berlin, Germany')
  const farm = createFarm(start)
  const selected = changeSettings(farm, { ...farm.settings, location: match.label, locationCoordinates: match.coordinates }, start)
  const live = await fetchLiveForecast(selected.settings.location, start, undefined, selected.settings.locationCoordinates)
  assert.equal(live.timeZone, 'Europe/Berlin')
  const withLive = { ...selected, weather: { ...selected.weather, live } }
  assert.equal(demoWeather.forecast(withLive)?.temperature, 7)
  const differentCoordinates = changeSettings(withLive, {
    ...withLive.settings, locationCoordinates: { ...match.coordinates, longitude: 13.42 },
  }, start + 1000)
  assert.equal(differentCoordinates.weather.live, null)
})

test('Live Mode reports unconnected devices and sensors as offline/unavailable and ignores manual connection edits', () => {
  const farm = createFarm(start)
  const live = changeSettings(farm, { ...farm.settings, demo: false }, start + 1000)

  assert.equal(deviceConnection(live, 'controller'), 'offline')
  assert.equal(deviceConnection(live, 'camera'), 'offline')
  assert.equal(deviceConnection(live, 'soil'), 'offline')
  assert.equal(deviceConnection(live, 'pump'), 'offline')
  assert.equal(sensorStatus(live, 'moisture', start + 1000), 'unavailable')
  assert.equal(getReading(live, 'moisture', start + 1000), null)
  assert.equal(cameraOnline(live), false)
  assert.equal(actuatorState(live, 'pump'), 'Offline')

  const edited = updateDevice(live, 'controller', 'offline', start + 2000, 'Custom Controller')
  assert.equal(edited.devices.controller.label, 'Custom Controller')
  assert.equal(edited.devices.controller.connection, 'online')
  assert.equal(deviceConnection(edited, 'controller'), 'offline')

  const restored = changeSettings(edited, { ...edited.settings, demo: true }, start + 3000)
  assert.equal(deviceConnection(restored, 'controller'), 'online')
  assert.equal(cameraOnline(restored), true)
})

test('applyLiveHardware updates device connections and sensor readings in Live Mode', () => {
  const farm = createFarm(start)
  const live = changeSettings(farm, { ...farm.settings, demo: false }, start + 1000)
  assert.equal(deviceConnection(live, 'controller'), 'offline')

  const connected = applyLiveHardware(live, {
    timestamp: start + 2000,
    heartbeat_timeout_sec: 30,
    devices: {
      controller: { connection: 'online', last_seen: start + 2000 },
      soil: { connection: 'online', last_seen: start + 2000 },
      pump: { connection: 'online', last_seen: start + 2000 },
    },
    sensors: {
      moisture: { value: 38.5, at: start + 2000 },
    },
    actuators: {},
  }, start + 2000)

  assert.equal(deviceConnection(connected, 'controller'), 'online')
  assert.equal(deviceConnection(connected, 'soil'), 'online')
  assert.equal(deviceConnection(connected, 'pump'), 'online')
  assert.equal(deviceConnection(connected, 'camera'), 'offline')
  assert.equal(getReading(connected, 'moisture', start + 2000), 38.5)
  assert.ok(!connected.alerts.some(a => a.key === 'live-device-camera' && !a.resolved))
  assert.ok(!connected.alerts.some(a => a.key === 'live-device-controller' && !a.resolved))

  const disconnected = applyLiveHardware(connected, null, start + 3000)
  assert.equal(deviceConnection(disconnected, 'controller'), 'offline')
  assert.equal(deviceConnection(disconnected, 'soil'), 'offline')
  const controllerAlert = disconnected.alerts.find(a => a.key === 'live-device-controller' && !a.resolved)
  assert.ok(controllerAlert)
  assert.equal(controllerAlert.severity, 'critical')
  assert.equal(controllerAlert.live, true)

  const repeatedDisconnect = applyLiveHardware(disconnected, null, start + 4000)
  assert.equal(repeatedDisconnect.alerts.filter(a => a.key === 'live-device-controller' && !a.resolved).length, 1)

  const reconnected = applyLiveHardware(repeatedDisconnect, {
    timestamp: start + 5000,
    heartbeat_timeout_sec: 30,
    devices: {
      controller: { connection: 'online', last_seen: start + 5000 },
    },
    sensors: {},
    actuators: {},
  }, start + 5000)
  assert.ok(reconnected.alerts.find(a => a.id === controllerAlert.id)?.resolved)
})

test('remote readings display without a gateway, expire, and stay out of local safety readings', () => {
  const farm = createFarm(start)
  const live = changeSettings(farm, { ...farm.settings, demo: false }, start)
  const cloud = { moisture: { value: 0, at: start }, humidity: { value: null, at: start } }
  assert.deepEqual(displayedSensorReading(live, 'moisture', start + 5000, cloud), {
    value: 0, at: start, cloud: true, status: 'warning',
  })
  assert.equal(displayedSensorReading(live, 'humidity', start + 5000, cloud).status, 'empty')
  assert.deepEqual(displayedSensorReading(live, 'moisture', start + 31_000, cloud), {
    value: null, at: start, cloud: true, status: 'stale',
  })
  assert.equal(getReading(live, 'moisture', start + 5000), null)
  assert.equal(displayedSensorReading(farm, 'moisture', start, cloud).cloud, false)

  const connected = applyLiveHardware(live, {
    timestamp: start,
    heartbeat_timeout_sec: 30,
    devices: { controller: { connection: 'online', last_seen: start }, soil: { connection: 'online', last_seen: start } },
    sensors: { moisture: { value: 44, at: start } },
    actuators: {},
  }, start)
  assert.equal(displayedSensorReading(connected, 'moisture', start, cloud).value, 44)
})

test('recent history fills gaps in the remote feed without replacing current sensor results', () => {
  const farm = createFarm(start)
  const live = changeSettings(farm, { ...farm.settings, demo: false }, start)
  const readings = withSensorHistoryFallback({ temperature: { value: null, at: start + 5000 } }, {
    at: start, values: { moisture: 48, temperature: 28 }, live: true,
  })
  assert.equal(displayedSensorReading(live, 'moisture', start + 60_000, readings).value, 48)
  assert.equal(displayedSensorReading(live, 'moisture', start + 91_000, readings).status, 'stale')
  assert.equal(displayedSensorReading(live, 'temperature', start + 5000, readings).status, 'empty')
  assert.equal(getReading(live, 'moisture', start + 60_000), null)
})

test('live DHT11 readings reach cards and history and expire independently', () => {
  const farm = createFarm(start)
  const live = changeSettings(farm, { ...farm.settings, demo: false }, start)
  const devices = {
    controller: { connection: 'online', last_seen: start },
    soil: { connection: 'online', last_seen: start },
    climate: { connection: 'online', last_seen: start },
  } as const
  const sensors = {
    moisture: { value: 50, at: start },
    temperature: { value: 28, at: start },
    humidity: { value: 76, at: start },
  }
  const snapshot = { timestamp: start, heartbeat_timeout_sec: 30, devices, sensors, actuators: {} }
  const connected = applyLiveHardware(live, snapshot, start)
  assert.equal(getReading(connected, 'temperature', start), 28)
  assert.equal(getReading(connected, 'humidity', start), 76)
  assert.deepEqual(connected.samples.at(-1)?.values, { moisture: 50, temperature: 28, humidity: 76 })

  const at = start + 31_000
  const partial = applyLiveHardware(connected, {
    ...snapshot,
    timestamp: at,
    sensors: { ...sensors, moisture: { value: 51, at }, humidity: { value: 77, at } },
  }, at)
  assert.equal(sensorStatus(partial, 'temperature', at), 'stale')
  assert.equal(getReading(partial, 'temperature', at), null)
  assert.deepEqual(partial.samples.at(-1)?.values, { moisture: 51, humidity: 77 })

  const missingAt = at + 5000
  const unavailable = applyLiveHardware(partial, {
    ...snapshot,
    timestamp: missingAt,
    sensors: {
      moisture: { value: 52, at: missingAt },
      temperature: { value: null, at: missingAt },
      humidity: { value: 110, at: missingAt },
    },
  }, missingAt)
  assert.equal(sensorStatus(unavailable, 'temperature', missingAt), 'empty')
  assert.equal(sensorStatus(unavailable, 'humidity', missingAt), 'invalid')
  assert.deepEqual(unavailable.samples.at(-1)?.values, { moisture: 52 })
})

test('categorized demo scenarios apply expected conditions and normal restores all', () => {
  let farm = createFarm(start)
  farm = runScenario(farm, 'emergency', start + 1000)
  assert.equal(farm.emergency, true)

  farm = runScenario(farm, 'wet', start + 2000)
  assert.equal(getReading(farm, 'moisture', start + 2000), 82)

  farm = runScenario(farm, 'wilting', start + 4000)
  assert.equal(farm.analyses.find(r => r.kind === 'freshness')?.attention, true)

  farm = runScenario(farm, 'weather-outage', start + 5000)
  assert.equal(farm.weather.mode, 'unavailable')

  farm = runScenario(farm, 'sunny', start + 5500)
  assert.equal(farm.weather.mode, 'sunny')
  const sunnyForecast = demoWeather.forecast(farm)
  assert.equal(sunnyForecast?.condition, 'Sunny')
  assert.equal(sunnyForecast?.rainfall, 0)
  assert.equal(sunnyForecast?.rainChance, 5)

  farm = runScenario(farm, 'pump-off', start + 6000)
  assert.equal(deviceConnection(farm, 'pump'), 'offline')

  farm = runScenario(farm, 'sensor-fault', start + 7000)
  assert.equal(sensorStatus(farm, 'moisture', start + 7000), 'invalid')

  farm = runScenario(farm, 'normal', start + 8000)
  assert.equal(farm.emergency, false)
  assert.equal(farm.weather.mode, 'normal')
  assert.equal(deviceConnection(farm, 'pump'), 'online')
  assert.equal(sensorStatus(farm, 'moisture', start + 8000), 'normal')
})

test('createFarm populates enough demo history, results, and alerts to fill visible UI panels', () => {
  const farm = createFarm(start)
  assert.ok(farm.analyses.filter(item => item.kind === 'freshness').length >= 6)
  assert.ok(farm.analyses.filter(item => item.kind === 'disease').length >= 6)
  assert.ok(farm.records.filter(row => row.type === 'watering').length >= 5)
  assert.ok(farm.alerts.length >= 3)
})

test('selectVisibleFarmState hides fake data in Live Mode while keeping live data, and shows both in Demo Mode', () => {
  let farm = createFarm(start)
  farm = addLiveSnapshot(farm, 'https://example.supabase.co/snap.jpg', 'esp32-live.jpg', start + 1000)
  // Default uploaded image analysis (fake/test data, live = false)
  farm = applyAnalysisResults(farm, [{
    id: 'ai-upload-demo', kind: 'disease', label: 'Tomato · Healthy', score: 92, at: start + 1200,
    source: 'AI model · uploaded.jpg', explanation: 'Healthy', attention: false,
  }], start + 1200, 'AI model', false)
  // Real-data analysis (live = true)
  farm = applyAnalysisResults(farm, [{
    id: 'ai-fresh-1', kind: 'freshness', label: 'Fresh', score: 95, at: start + 1500,
    source: 'AI model · esp32-live.jpg', explanation: 'Model confidence is 95%.', attention: false,
  }], start + 1500, 'AI model', true)

  let liveMode = changeSettings(farm, { ...farm.settings, demo: false }, start + 2000)
  liveMode = applyLiveHardware(liveMode, {
    timestamp: start + 3000,
    heartbeat_timeout_sec: 30,
    devices: {
      controller: { connection: 'online', last_seen: start + 3000 },
      soil: { connection: 'online', last_seen: start + 3000 },
    },
    sensors: { moisture: { value: 44, at: start + 3000 } },
    actuators: {},
  }, start + 3000)

  const liveVisible = selectVisibleFarmState(liveMode)
  assert.equal(liveVisible.samples.length, 1)
  assert.equal(liveVisible.samples[0].live, true)
  assert.equal(liveVisible.snapshots.length, 1)
  assert.equal(liveVisible.snapshots[0].filename, 'esp32-live.jpg')
  assert.equal(liveVisible.analyses.length, 1)
  assert.equal(liveVisible.analyses[0].id, 'ai-fresh-1')
  assert.equal(liveVisible.records.every(r => r.live === true), true)
  assert.ok(liveVisible.alerts.every(a => a.live === true))
  assert.equal(liveVisible.alerts.length, 0)
  assert.equal(liveVisible.lastWatering, null)
  assert.equal(liveVisible.devices.pump.lastSeen, null)
  assert.equal(demoWeather.forecast(liveVisible), null)

  const backToDemo = changeSettings(liveMode, { ...liveMode.settings, demo: true }, start + 4000)
  const demoVisible = selectVisibleFarmState(backToDemo)
  assert.ok(demoVisible.samples.length > 1)
  assert.ok(demoVisible.snapshots.length > 1)
  assert.ok(demoVisible.analyses.some(item => item.id === 'ai-upload-demo'))
  assert.ok(demoVisible.analyses.some(item => item.id === 'ai-fresh-1'))
  assert.ok(demoVisible.alerts.length >= 3)
  assert.ok(demoWeather.forecast(demoVisible) !== null)
})

test('entries saved by the removed fertilizer dispenser stay hidden in Demo and Live Mode', () => {
  const base = createFarm(start)
  const saved = {
    ...base,
    records: [...base.records, { id: 'old-dose', at: start, type: 'fertilizer', value: 12, status: 'Estimated', source: 'Automation', description: 'Old dose', live: true }],
    alerts: [...base.alerts, ...[['Fertilization', undefined], ['Device connection', 'device-dispenser'], ['Device connection', 'live-device-dispenser'], ['Device connection', 'live-device-pump']].map(([category, key], index) => ({
      id: `old-${index}`, key, category, title: 'Old alert', description: '', severity: 'info', at: start, read: false, acknowledged: false, route: '/devices', live: true,
    }))],
  } as unknown as FarmState
  for (const demo of [true, false]) {
    const visible = selectVisibleFarmState({ ...saved, settings: { ...saved.settings, demo } })
    assert.ok(!visible.records.some(row => row.id === 'old-dose'))
    assert.deepEqual(visible.alerts.filter(alert => alert.title === 'Old alert').map(alert => alert.key), ['live-device-pump'])
  }
})

test('deleting a snapshot preserves other images and remembers deleted live images after restart', () => {
  const farm = addLiveSnapshot(createFarm(start), 'https://example.supabase.co/snap.jpg', 'capture.jpg', start + 1000)
  const [live, demo, ...others] = farm.snapshots
  const withoutLive = removeSnapshot(farm, live.id)
  const restarted = restartFarm(JSON.parse(JSON.stringify(withoutLive)), start + 2000)

  assert.deepEqual(restarted.snapshots.map(item => item.id), [demo, ...others].map(item => item.id))
  assert.equal(isSnapshotDeleted(restarted, live.id), true)
  assert.equal(removeSnapshot(restarted, live.id), restarted)

  const withoutDemo = removeSnapshot(restarted, demo.id)
  assert.deepEqual(withoutDemo.snapshots.map(item => item.id), others.map(item => item.id))
  assert.equal(isSnapshotDeleted(withoutDemo, demo.id), false)
  assert.equal(withoutDemo.records, restarted.records)

  const missedUpload = removeSnapshot(withoutDemo, 'pending-shared-id', true)
  assert.equal(isSnapshotDeleted(missedUpload, 'pending-shared-id'), true)
  assert.equal(missedUpload.snapshots, withoutDemo.snapshots)
})

test('captureLiveCameraSnapshot stores live snapshot and sendEmergencyStop posts hardware emergency state', async () => {
  const originalFetch = globalThis.fetch
  const requests: Array<{ url: string; method: string; body?: string }> = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    requests.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined })
    if (url.endsWith('/camera/capture')) {
      return new Response(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }), {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'X-Capture-Timestamp': String(start + 5000),
          'X-Capture-Filename': 'esp32-live.jpg',
        },
      })
    }
    return new Response(JSON.stringify({ status: 'ok', emergency: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch

  try {
    const captured = await captureLiveCameraSnapshot()
    assert.equal(captured.filename, 'esp32-live.jpg')
    assert.equal(captured.at, start + 5000)
    assert.ok(captured.imageUrl.startsWith('blob:'))

    const updated = addLiveSnapshot(createFarm(start), captured.imageUrl, captured.filename, captured.at)
    assert.equal(updated.snapshots[0].imageUrl, captured.imageUrl)
    assert.equal(getSnapshotImageAsset(updated.snapshots[0]).filename, 'esp32-live.jpg')
    assert.equal(getSnapshotImageAsset(updated.snapshots[0]).url, captured.imageUrl)

    assert.equal(await sendEmergencyStop(true), true)
    assert.equal(await sendEmergencyStop(false), true)
    const emergencyCalls = requests.filter(r => r.url.endsWith('/emergency'))
    assert.equal(emergencyCalls.length, 2)
    assert.equal(emergencyCalls[0].body, JSON.stringify({ active: true }))
    assert.equal(emergencyCalls[1].body, JSON.stringify({ active: false }))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Live Mode telemetry generates and resolves Environment, Low reservoir, and sensor fault alerts', () => {
  const farm = createFarm(start)
  const live = changeSettings(farm, { ...farm.settings, demo: false }, start + 1000)

  const alerted = applyLiveHardware(live, {
    timestamp: start + 2000,
    heartbeat_timeout_sec: 30,
    devices: {
      controller: { connection: 'online', last_seen: start + 2000 },
      soil: { connection: 'online', last_seen: start + 2000 },
      reservoir: { connection: 'online', last_seen: start + 2000 },
      climate: { connection: 'online', last_seen: start + 2000 },
    },
    sensors: {
      moisture: { value: 19, at: start + 2000 },
      reservoir: { value: 12, at: start + 2000 },
      temperature: { value: 999, at: start + 2000 },
    },
    actuators: {},
  }, start + 2000)

  const moistureAlert = alerted.alerts.find(a => a.key === 'live-sensor-moisture-low' && !a.resolved)
  const reservoirAlert = alerted.alerts.find(a => a.key === 'live-sensor-reservoir-critical' && !a.resolved)
  const tempFaultAlert = alerted.alerts.find(a => a.key === 'live-sensor-temperature-invalid' && !a.resolved)
  assert.ok(moistureAlert && moistureAlert.category === 'Environment' && moistureAlert.severity === 'warning' && moistureAlert.live)
  assert.ok(reservoirAlert && reservoirAlert.category === 'Low reservoir' && reservoirAlert.severity === 'critical' && reservoirAlert.live)
  assert.ok(tempFaultAlert && tempFaultAlert.category === 'System' && tempFaultAlert.severity === 'warning' && tempFaultAlert.live)

  const repeatedPoll = applyLiveHardware(alerted, {
    timestamp: start + 2500,
    heartbeat_timeout_sec: 30,
    devices: {
      controller: { connection: 'online', last_seen: start + 2500 },
      soil: { connection: 'online', last_seen: start + 2500 },
      reservoir: { connection: 'online', last_seen: start + 2500 },
      climate: { connection: 'online', last_seen: start + 2500 },
    },
    sensors: {
      moisture: { value: 19, at: start + 2500 },
      reservoir: { value: 12, at: start + 2500 },
      temperature: { value: 999, at: start + 2500 },
    },
    actuators: {},
  }, start + 2500)
  assert.equal(repeatedPoll.alerts.filter(a => a.key === 'live-sensor-temperature-invalid').length, 1)

  const recovered = applyLiveHardware(alerted, {
    timestamp: start + 3000,
    heartbeat_timeout_sec: 30,
    devices: {
      controller: { connection: 'online', last_seen: start + 3000 },
      soil: { connection: 'online', last_seen: start + 3000 },
      reservoir: { connection: 'online', last_seen: start + 3000 },
      climate: { connection: 'online', last_seen: start + 3000 },
    },
    sensors: {
      moisture: { value: 45, at: start + 3000 },
      reservoir: { value: 78, at: start + 3000 },
      temperature: { value: 28, at: start + 3000 },
    },
    actuators: {},
  }, start + 3000)

  assert.ok(recovered.alerts.find(a => a.id === moistureAlert.id)?.resolved)
  assert.ok(recovered.alerts.find(a => a.id === reservoirAlert.id)?.resolved)
  assert.ok(recovered.alerts.find(a => a.id === tempFaultAlert.id)?.resolved)
})

test('buildHardwareConfig packages weather rain decision and applyLiveHardware ingests ESP32 events once', () => {
  const farm = createFarm(start)
  const noWeatherCfg = buildHardwareConfig(farm)
  assert.equal(noWeatherCfg.weather.available, false)
  assert.equal(noWeatherCfg.weather.rain_expected, false)
  assert.equal(noWeatherCfg.irrigation.trigger, farm.settings.irrigation.trigger)

  const rainyFarm = {
    ...farm,
    weather: {
      ...farm.weather,
      live: {
        at: start,
        updatedAt: start,
        location: farm.settings.location,
        condition: 'Light rain' as const,
        temperature: 27,
        humidity: 88,
        wind: 12,
        rainChance: 75,
        rainfall: 4.2,
        hourly: [
          { at: start + 3_600_000, condition: 'Light rain' as const, temperature: 27, rainChance: 80, rainfall: 2.5 },
        ],
        daily: Array.from({ length: 8 }, (_, idx) => ({
          at: start + idx * DAY,
          condition: 'Light rain' as const,
          temperature: 28,
          rainChance: 60 + idx,
          rainfall: idx === 0 ? 4.2 : 1.5,
        })),
      },
    },
  }
  const rainyCfg = buildHardwareConfig(rainyFarm)
  assert.equal(rainyCfg.weather.available, true)
  assert.equal(rainyCfg.weather.rain_expected, true)
  assert.equal(rainyCfg.weather.next_3h_max_rain_chance, 80)
  assert.equal(rainyCfg.weather.next_3h_rainfall_mm, 2.5)
  assert.equal(rainyCfg.weather.hourly.length, 1)
  assert.deepEqual(rainyCfg.weather.hourly[0], { at: start + 3_600_000, rain_chance: 80, rainfall_mm: 2.5 })
  assert.equal(rainyCfg.weather.daily.length, 7)
  assert.deepEqual(rainyCfg.weather.daily[6], { at: start + 6 * DAY, rain_chance: 66, rainfall_mm: 1.5 })

  const live = changeSettings(rainyFarm, { ...rainyFarm.settings, demo: false }, start + 1000)
  const snapshot = {
    timestamp: start + 2000,
    heartbeat_timeout_sec: 30,
    devices: { controller: { connection: 'online' as const, last_seen: start + 2000 } },
    sensors: {},
    actuators: {},
    events: [
      { id: 'rain-1', type: 'rain-skip' as const, description: 'Expected rain interrupted automatic watering.', at: start + 2000 },
    ],
  }

  const withEvents = applyLiveHardware(live, snapshot, start + 2500)
  assert.ok(withEvents.records.some(r => r.id === 'hw-event-rain-1' && r.live === true))
  assert.ok(withEvents.alerts.some(a => a.key === 'hw-event-rain-1' && a.category === 'Irrigation' && a.live === true))

  const polledAgain = applyLiveHardware(withEvents, snapshot, start + 5000)
  assert.equal(polledAgain.records.filter(r => r.id === 'hw-event-rain-1').length, 1)
  assert.equal(polledAgain.alerts.filter(a => a.key === 'hw-event-rain-1').length, 1)
})

test('hasOnlineLiveDevice and isFreshLiveSnapshot evaluate remote live hardware snapshots', () => {
  const freshSnap = {
    timestamp: start,
    heartbeat_timeout_sec: 30,
    devices: { controller: { connection: 'online' as const, last_seen: start } },
    sensors: {},
    actuators: {},
  }
  assert.equal(hasOnlineLiveDevice(freshSnap), true)
  assert.equal(isFreshLiveSnapshot(freshSnap, start + 15_000), true)
  assert.equal(isFreshLiveSnapshot(freshSnap, start + 35_000), false)
  assert.equal(hasOnlineLiveDevice({ ...freshSnap, devices: { controller: { connection: 'offline', last_seen: start } } }), false)
  assert.equal(isFreshLiveSnapshot(null, start), false)
})

test('snapshotFromSensorSample updates live reading displays without duplicating samples', () => {
  const farm = changeSettings(createFarm(start), { ...createFarm(start).settings, demo: false }, start + 1000)
  const sample = { at: start + 2000, values: { moisture: 47.2, temperature: 29.1, humidity: 64 }, live: true }
  const snap = snapshotFromSensorSample(sample)
  const updated = applyLiveHardware({ ...farm, samples: [sample] }, snap, start + 2500, false)

  assert.equal(deviceConnection(updated, 'controller'), 'online')
  assert.equal(deviceConnection(updated, 'soil'), 'online')
  assert.equal(deviceConnection(updated, 'climate'), 'online')
  assert.equal(getReading(updated, 'moisture', start + 2500), 47.2)
  assert.equal(getReading(updated, 'temperature', start + 2500), 29.1)
  assert.equal(getReading(updated, 'humidity', start + 2500), 64)
  assert.equal(updated.samples.length, 1)
})

test('mergeAlert preserves monotonic read, acknowledged, and resolved flags against stale updates', () => {
  const existing = {
    id: 'alert-1', category: 'Environment' as const, title: 'Soil moisture low',
    description: '19%', severity: 'warning' as const, at: start, read: true, acknowledged: true, resolved: false, route: '/environment', live: true,
  }
  const staleIncoming = { ...existing, read: false, acknowledged: false, resolved: true }
  const merged = mergeAlert(existing, staleIncoming)
  assert.equal(merged.read, true)
  assert.equal(merged.acknowledged, true)
  assert.equal(merged.resolved, true)
  assert.deepEqual(mergeAlert(undefined, staleIncoming), staleIncoming)
})

test('applyLiveHardware tolerates missing sensors map and displayedSensorReading falls back to cloud sensor_latest', () => {
  const live = changeSettings(createFarm(start), { ...createFarm(start).settings, demo: false }, start + 1000)
  const snapshotWithoutSensors = {
    timestamp: start + 2000,
    heartbeat_timeout_sec: 30,
    devices: {
      controller: { connection: 'online' as const, last_seen: start + 2000 },
      soil: { connection: 'online' as const, last_seen: start + 2000 },
    },
    actuators: {},
  } as unknown as Parameters<typeof applyLiveHardware>[1]

  const updated = applyLiveHardware(live, snapshotWithoutSensors, start + 2000)
  const displayed = displayedSensorReading(updated, 'moisture', start + 4000, {
    moisture: { value: 26, at: start + 3000 },
  })
  assert.equal(displayed.value, 26)
  assert.equal(displayed.cloud, true)
  assert.equal(displayed.status, 'warning')
})

test('applyLiveHardware with generateAlerts=false updates device status without creating stale or offline alerts', () => {
  const base = createFarm(start)
  const live = changeSettings(base, { ...base.settings, demo: false }, start + 1000)
  const staleCheckNow = start + 60_000
  const withOldSensorTimestamp = {
    ...live,
    sensors: {
      ...live.sensors,
      moisture: { ...live.sensors.moisture, at: start },
    },
  }
  const remoteSnapshot = {
    timestamp: staleCheckNow,
    heartbeat_timeout_sec: 30,
    devices: {
      controller: { connection: 'online' as const, last_seen: staleCheckNow },
      soil: { connection: 'online' as const, last_seen: staleCheckNow },
    },
    sensors: {},
    actuators: {},
  }

  const updated = applyLiveHardware(withOldSensorTimestamp, remoteSnapshot, staleCheckNow, false, false)
  assert.equal(deviceConnection(updated, 'controller'), 'online')
  assert.equal(deviceConnection(updated, 'soil'), 'online')
  assert.ok(!updated.alerts.some(a => a.key?.startsWith('live-sensor-')))

  const cleared = applyLiveHardware(updated, null, staleCheckNow + 5000, false, false)
  assert.equal(deviceConnection(cleared, 'controller'), 'offline')
  assert.equal(deviceConnection(cleared, 'soil'), 'offline')
  assert.ok(!cleared.alerts.some(a => a.key?.startsWith('live-device-')))
})

test('selectVisibleFarmState preserves actual live lastSeen when devices go offline', () => {
  const base = createFarm(start)
  const live = changeSettings(base, { ...base.settings, demo: false }, start + 1000)
  const seenAt = start + 2500
  const connected = applyLiveHardware(live, {
    timestamp: seenAt,
    heartbeat_timeout_sec: 30,
    devices: {
      controller: { connection: 'online', last_seen: seenAt },
      soil: { connection: 'online', last_seen: seenAt },
    },
    sensors: { moisture: { value: 42, at: seenAt } },
    actuators: {},
  }, seenAt)

  const disconnected = applyLiveHardware(connected, null, seenAt + 40_000)
  const visible = selectVisibleFarmState(disconnected)
  assert.equal(deviceConnection(visible, 'controller'), 'offline')
  assert.equal(deviceConnection(visible, 'soil'), 'offline')
  assert.equal(visible.devices.controller.lastSeen, seenAt)
  assert.equal(visible.devices.soil.lastSeen, seenAt)
  assert.equal(visible.devices.pump.lastSeen, null)
})
