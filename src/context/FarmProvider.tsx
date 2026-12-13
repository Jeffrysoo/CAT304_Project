import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { analyze, applyAnalysisResults } from '../services/analysis'
import { addLiveSnapshot, cameraOnline, captureLiveCameraSnapshot } from '../services/camera'
import { checkDiseaseApiHealth, detectNewCapture, predictSnapshotWithApi, type DiseaseApiHealth } from '../services/diseaseApi'
import { createFarm, demoImageInput, restartFarm } from '../services/farm'
import { applyLiveHardware, fetchHardwareTelemetry } from '../services/hardwareApi'
import { demoProvider, type FarmProvider as Provider } from '../services/provider'
import { sameForecastLocation } from '../services/weather'
import { fetchLiveForecast } from '../services/weatherApi'
import type { FarmState, Outcome, Snapshot } from '../types/farm'
import { FarmContext, type Feedback } from './FarmContext'

export function FarmProvider({ children, provider = demoProvider }: { children: ReactNode; provider?: Provider }) {
  const [now, setNow] = useState(Date.now)
  const [state, setState] = useState(() => {
    const saved = provider.settings.load()
    return saved ? restartFarm(saved, now) : createFarm(now)
  })
  const current = useRef(state)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [persistenceError, setPersistenceError] = useState(false)
  const [apiHealth, setApiHealthState] = useState<DiseaseApiHealth>({ ok: false })
  const apiHealthRef = useRef<DiseaseApiHealth>({ ok: false })
  const [analyzingCaptureCount, setAnalyzingCaptureCount] = useState(0)
  const analyzedSnapshotIds = useRef(new Set(state.snapshots.map(snapshot => snapshot.id)))
  const abortRef = useRef<AbortController | null>(null)

  const notify = useCallback((text: string, ok = true) => setFeedback({ text, ok }), [])
  const dismiss = useCallback(() => setFeedback(null), [])
  const setApiHealth = useCallback((next: DiseaseApiHealth) => {
    apiHealthRef.current = next
    setApiHealthState(next)
  }, [])
  const applyState = useCallback((next: FarmState) => {
    if (next === current.current) return
    current.current = next
    setState(next)
  }, [])

  const analyzeCapturedSnapshot = useCallback(async (snapshot: Snapshot, trigger: 'manual' | 'auto') => {
    if (analyzedSnapshotIds.current.has(snapshot.id)) return
    analyzedSnapshotIds.current.add(snapshot.id)
    const signal = abortRef.current?.signal
    if (signal?.aborted) return

    setAnalyzingCaptureCount(count => count + 1)
    try {
      const results = await predictSnapshotWithApi(snapshot, Date.now(), signal)
      if (signal?.aborted) return
      if (!apiHealthRef.current.modelName) {
        void checkDiseaseApiHealth(signal).then(health => {
          if (!signal?.aborted && health.ok) setApiHealth(health)
        })
      }
      setApiHealth({ ...apiHealthRef.current, ok: true })
      const at = Date.now()
      applyState(applyAnalysisResults(current.current, results, at, 'AI model'))
      setNow(at)
      if (trigger === 'manual') notify('AI plant health analysis complete.')
    } catch {
      if (signal?.aborted) return
      setApiHealth({ ok: false })
      const at = Date.now()
      applyState(analyze(current.current, demoImageInput, at, undefined, provider.analysis))
      setNow(at)
      if (trigger === 'manual') notify('AI API offline — used local fallback analysis.')
    } finally {
      if (!signal?.aborted) setAnalyzingCaptureCount(count => Math.max(0, count - 1))
    }
  }, [applyState, notify, provider.analysis, setApiHealth])

  const commit = useCallback((next: FarmState, trigger: 'manual' | 'auto' = 'auto') => {
    if (next === current.current) return
    const prevTopId = current.current.snapshots[0]?.id
    applyState(next)
    const captured = detectNewCapture(prevTopId, next)
    if (captured) void analyzeCapturedSnapshot(captured, trigger)
  }, [analyzeCapturedSnapshot, applyState])

  useEffect(() => {
    const controller = new AbortController()
    abortRef.current = controller
    void checkDiseaseApiHealth(controller.signal).then(health => {
      if (!controller.signal.aborted) setApiHealth(health)
    })
    return () => controller.abort()
  }, [setApiHealth])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const at = Date.now()
      setNow(at)
      commit(provider.advance(current.current, at), 'auto')
    }, 1000)
    return () => window.clearInterval(timer)
  }, [commit, provider])

  const { location, locationCoordinates } = state.settings
  useEffect(() => {
    const selection = { location, locationCoordinates }
    const controller = new AbortController()
    const loadWeather = () => {
      void fetchLiveForecast(location, Date.now(), controller.signal, locationCoordinates)
        .then(forecast => {
          const prev = current.current
          if (controller.signal.aborted || !sameForecastLocation(prev.settings, selection)) return
          applyState({
            ...prev,
            weather: {
              ...prev.weather,
              live: forecast,
              updatedAt: prev.weather.mode === 'normal' ? forecast.updatedAt : prev.weather.updatedAt,
            },
          })
        })
        .catch(() => {
          // Keep offline fallback weather when Open-Meteo is unreachable.
        })
    }
    loadWeather()
    const timer = window.setInterval(loadWeather, 20 * 60_000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [applyState, location, locationCoordinates])

  useEffect(() => {
    if (state.settings.demo) {
      if (current.current.liveHardware != null) {
        applyState(applyLiveHardware(current.current, null, Date.now()))
      }
      return
    }
    const controller = new AbortController()
    const poll = () => {
      void fetchHardwareTelemetry(controller.signal)
        .then(snapshot => {
          if (!controller.signal.aborted) {
            applyState(applyLiveHardware(current.current, snapshot, Date.now()))
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            applyState(applyLiveHardware(current.current, null, Date.now()))
          }
        })
    }
    poll()
    const timer = window.setInterval(poll, 3000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [applyState, state.settings.demo])

  useEffect(() => {
    setPersistenceError(!provider.settings.save(state))
  }, [state, provider])

  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(dismiss, 5500)
    return () => window.clearTimeout(timer)
  }, [dismiss, feedback])

  const change = (operation: (state: FarmState, at: number) => FarmState, message?: string) => {
    const at = Date.now()
    commit(operation(current.current, at), 'manual')
    setNow(at)
    if (message) notify(message)
  }
  const run = (operation: (state: FarmState, at: number) => Outcome) => {
    const at = Date.now()
    const result = operation(current.current, at)
    commit(result.state, 'manual')
    setNow(at)
    notify(result.message, result.ok)
  }
  const captureAndAnalyze = useCallback(async () => {
    if (!cameraOnline(current.current)) {
      notify('The camera is currently unavailable.', false)
      return
    }
    const signal = abortRef.current?.signal
    try {
      const captured = await captureLiveCameraSnapshot(signal)
      if (signal?.aborted) return
      commit(addLiveSnapshot(current.current, captured.imageUrl, captured.filename, captured.at, 'Manual control'), 'manual')
      setNow(captured.at)
      notify('ESP32-CAM image captured.')
    } catch {
      if (signal?.aborted) return
      if (current.current.settings.demo) {
        const at = Date.now()
        const result = provider.camera.capture(current.current, at, 'Manual control')
        commit(result.state, 'manual')
        setNow(at)
        notify(result.ok ? 'Live camera unavailable — captured demo image.' : result.message, result.ok)
      } else {
        notify('Could not capture from ESP32-CAM. Check the camera connection or backend.', false)
      }
    }
  }, [commit, notify, provider.camera])
  return <FarmContext.Provider value={{
    state, now, provider, feedback, apiHealth, setApiHealth,
    analyzingCapture: analyzingCaptureCount > 0, captureAndAnalyze, change, run, notify, dismiss, persistenceError,
  }}>{children}</FarmContext.Provider>
}
