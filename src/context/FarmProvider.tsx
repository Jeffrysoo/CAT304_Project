import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { analyze, applyAnalysisResults } from '../services/analysis'
import { addLiveSnapshot, cameraOnline, captureLiveCameraSnapshot } from '../services/camera'
import { checkDiseaseApiHealth, detectNewCapture, predictSnapshotWithApi, type DiseaseApiHealth } from '../services/diseaseApi'
import { createFarm, demoImageInput, restartFarm, selectVisibleFarmState } from '../services/farm'
import {
  applyLiveHardware,
  fetchHardwareTelemetry,
  forwardRemoteCommandToLocalGateway,
  hasOnlineLiveDevice,
  isFreshLiveSnapshot,
  isLocalGatewayConnected,
  setLocalGatewayConnected,
  snapshotFromSensorSample,
  syncHardwareConfig,
} from '../services/hardwareApi'
import { demoProvider, type FarmProvider as Provider } from '../services/provider'
import {
  isSupabaseConfigured,
  loadSupabaseHydration,
  markRemoteCommandDispatched,
  saveActivityRecordsToSupabase,
  saveAnalysesToSupabase,
  saveAlertsToSupabase,
  saveDeviceStatusToSupabase,
  saveFarmSettingsToSupabase,
  subscribeToSupabaseRealtime,
  uploadSnapshotToSupabase,
} from '../services/supabase'
import { sameForecastLocation } from '../services/weather'
import { fetchLiveForecast } from '../services/weatherApi'
import type { FarmState, LiveHardwareSnapshot, Outcome, Snapshot } from '../types/farm'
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
  const syncedAnalysisIds = useRef(new Set(state.analyses.map(item => item.id)))
  const syncedRecordIds = useRef(new Set(state.records.map(item => item.id)))
  const syncedAlertState = useRef(new Map(state.alerts.map(item => [item.id, `${item.read}|${item.acknowledged}|${Boolean(item.resolved)}`])))
  const lastSyncedSettingsJson = useRef<string | null>(null)
  const remoteHardwareRef = useRef<LiveHardwareSnapshot | null>(null)
  const hydratedRef = useRef(false)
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
      applyState(applyAnalysisResults(current.current, results, at, 'AI model', Boolean(snapshot.live)))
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
    let unsubscribeRealtime = () => {}
    if (isSupabaseConfigured()) {
      void loadSupabaseHydration().then(hydrated => {
        if (controller.signal.aborted) return
        hydratedRef.current = true
        if (!hydrated) return
        const prev = current.current
        const mergeById = <T extends { id: string }>(incoming: T[], existing: T[], max: number) => {
          const map = new Map<string, T>()
          for (const item of existing) map.set(item.id, item)
          for (const item of incoming) map.set(item.id, item)
          return [...map.values()].slice(0, max)
        }
        const analyses = mergeById(hydrated.analyses, prev.analyses, 150).sort((a, b) => b.at - a.at)
        const snapshots = mergeById(hydrated.snapshots, prev.snapshots, 24).sort((a, b) => b.at - a.at)
        const alerts = mergeById(hydrated.alerts, prev.alerts, 100).sort((a, b) => b.at - a.at)
        const records = mergeById(hydrated.records, prev.records, 400).sort((a, b) => b.at - a.at)
        const sampleMap = new Map(prev.samples.map(s => [s.at, s]))
        for (const s of hydrated.samples) sampleMap.set(s.at, s)
        const samples = [...sampleMap.values()].sort((a, b) => a.at - b.at)

        for (const item of analyses) syncedAnalysisIds.current.add(item.id)
        for (const item of records) syncedRecordIds.current.add(item.id)
        for (const item of alerts) syncedAlertState.current.set(item.id, `${item.read}|${item.acknowledged}|${Boolean(item.resolved)}`)
        for (const item of snapshots) analyzedSnapshotIds.current.add(item.id)
        if (hydrated.settings) lastSyncedSettingsJson.current = JSON.stringify(hydrated.settings)
        const nowMs = Date.now()
        const latestSample = samples.at(-1)
        const hydratedRemote = isFreshLiveSnapshot(hydrated.liveHardware, nowMs)
          ? hydrated.liveHardware
          : latestSample
            ? snapshotFromSensorSample(latestSample, hydrated.liveHardware)
            : null
        if (hydratedRemote) remoteHardwareRef.current = hydratedRemote

        const nextSettings = hydrated.settings ?? prev.settings
        let nextState: FarmState = {
          ...prev,
          settings: nextSettings,
          analyses,
          snapshots,
          alerts,
          records,
          samples,
        }
        if (!nextSettings.demo && !isLocalGatewayConnected() && isFreshLiveSnapshot(hydratedRemote, nowMs)) {
          nextState = applyLiveHardware(nextState, hydratedRemote, nowMs, false)
        }
        applyState(nextState)
      })

      const upsertById = <T extends { id: string; at: number }>(list: T[], item: T, max: number) =>
        [item, ...list.filter(existing => existing.id !== item.id)].sort((a, b) => b.at - a.at).slice(0, max)

      unsubscribeRealtime = subscribeToSupabaseRealtime({
        onSettings: incoming => {
          const json = JSON.stringify(incoming)
          if (json === lastSyncedSettingsJson.current) return
          lastSyncedSettingsJson.current = json
          const prev = current.current
          if (JSON.stringify(prev.settings) === json) return
          applyState({ ...prev, settings: incoming })
        },
        onDeviceStatus: snapshot => {
          remoteHardwareRef.current = snapshot
          const prev = current.current
          if (!prev.settings.demo && !isLocalGatewayConnected()) {
            applyState(applyLiveHardware(prev, snapshot, Date.now()))
          }
        },
        onRemoteCommand: cmd => {
          if (!isLocalGatewayConnected()) return
          void forwardRemoteCommandToLocalGateway(cmd).then(ok => {
            if (ok) void markRemoteCommandDispatched(cmd.id)
          })
        },
        onAnalysis: item => {
          syncedAnalysisIds.current.add(item.id)
          const prev = current.current
          applyState({ ...prev, analyses: upsertById(prev.analyses, item, 150) })
        },
        onSnapshot: item => {
          analyzedSnapshotIds.current.add(item.id)
          const prev = current.current
          applyState({ ...prev, snapshots: upsertById(prev.snapshots, item, 24) })
        },
        onAlert: item => {
          syncedAlertState.current.set(item.id, `${item.read}|${item.acknowledged}|${Boolean(item.resolved)}`)
          const prev = current.current
          applyState({ ...prev, alerts: upsertById(prev.alerts, item, 100) })
        },
        onRecord: item => {
          syncedRecordIds.current.add(item.id)
          const prev = current.current
          applyState({ ...prev, records: upsertById(prev.records, item, 400) })
        },
        onSample: item => {
          const prev = current.current
          const sampleMap = new Map(prev.samples.map(s => [s.at, s]))
          sampleMap.set(item.at, item)
          const nextSamples = [...sampleMap.values()].sort((a, b) => a.at - b.at)
          const nextBase: FarmState = { ...prev, samples: nextSamples }
          if (!prev.settings.demo && !isLocalGatewayConnected()) {
            const snap = snapshotFromSensorSample(item, remoteHardwareRef.current)
            remoteHardwareRef.current = snap
            applyState(applyLiveHardware(nextBase, snap, Date.now(), false))
          } else {
            applyState(nextBase)
          }
        },
      })
    } else {
      hydratedRef.current = true
    }
    return () => {
      controller.abort()
      unsubscribeRealtime()
    }
  }, [applyState, setApiHealth])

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
      setLocalGatewayConnected(false)
      if (current.current.liveHardware != null) {
        applyState(applyLiveHardware(current.current, null, Date.now()))
      }
      return
    }
    const controller = new AbortController()
    const applyFallbackOrOffline = (nowMs: number) => {
      setLocalGatewayConnected(false)
      const remote = remoteHardwareRef.current
      if (isFreshLiveSnapshot(remote, nowMs)) {
        applyState(applyLiveHardware(current.current, remote, nowMs))
      } else {
        applyState(applyLiveHardware(current.current, null, nowMs))
      }
    }
    const poll = () => {
      void fetchHardwareTelemetry(controller.signal)
        .then(snapshot => {
          if (controller.signal.aborted) return
          const nowMs = Date.now()
          if (hasOnlineLiveDevice(snapshot)) {
            setLocalGatewayConnected(true)
            applyState(applyLiveHardware(current.current, snapshot, nowMs))
            if (isSupabaseConfigured()) {
              void saveDeviceStatusToSupabase(snapshot)
            }
          } else {
            applyFallbackOrOffline(nowMs)
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            applyFallbackOrOffline(Date.now())
          }
        })
    }
    poll()
    const timer = window.setInterval(poll, 5000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [applyState, state.settings.demo])

  useEffect(() => {
    setPersistenceError(!provider.settings.save(state))
  }, [state, provider])

  useEffect(() => {
    if (state.settings.demo) return
    const timer = window.setTimeout(() => {
      void syncHardwareConfig(current.current)
    }, 400)
    return () => window.clearTimeout(timer)
  }, [state.settings, state.weather.live])

  useEffect(() => {
    if (!isSupabaseConfigured() || !hydratedRef.current) return
    const json = JSON.stringify(state.settings)
    if (json === lastSyncedSettingsJson.current) return
    const timer = window.setTimeout(() => {
      lastSyncedSettingsJson.current = json
      void saveFarmSettingsToSupabase(state.settings)
    }, 500)
    return () => window.clearTimeout(timer)
  }, [state.settings])

  useEffect(() => {
    if (!isSupabaseConfigured() || !hydratedRef.current) return
    const newAnalyses = state.analyses.filter(item => {
      if (syncedAnalysisIds.current.has(item.id)) return false
      syncedAnalysisIds.current.add(item.id)
      return item.live === true
    })
    if (newAnalyses.length > 0) void saveAnalysesToSupabase(newAnalyses)

    const newRecords = state.records.filter(item => {
      if (syncedRecordIds.current.has(item.id)) return false
      syncedRecordIds.current.add(item.id)
      return item.live === true
    })
    if (newRecords.length > 0) void saveActivityRecordsToSupabase(newRecords)

    const newAlerts = state.alerts.filter(item => {
      const signature = `${item.read}|${item.acknowledged}|${Boolean(item.resolved)}`
      if (syncedAlertState.current.get(item.id) === signature) return false
      syncedAlertState.current.set(item.id, signature)
      return item.live === true
    })
    if (newAlerts.length > 0) void saveAlertsToSupabase(newAlerts)
  }, [state.analyses, state.records, state.alerts, state.settings.demo])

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
      const next = addLiveSnapshot(current.current, captured.imageUrl, captured.filename, captured.at, 'Manual control')
      const addedSnapshot = next.snapshots[0]
      commit(next, 'manual')
      setNow(captured.at)
      notify('ESP32-CAM image captured.')
      if (isSupabaseConfigured() && addedSnapshot) {
        void uploadSnapshotToSupabase(captured.blob, addedSnapshot).then(publicUrl => {
          if (!publicUrl || signal?.aborted) return
          const prev = current.current
          applyState({
            ...prev,
            snapshots: prev.snapshots.map(item => (item.id === addedSnapshot.id ? { ...item, imageUrl: publicUrl } : item)),
          })
        })
      }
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
  }, [applyState, commit, notify, provider.camera])
  const visibleState = useMemo(() => selectVisibleFarmState(state), [state])
  return <FarmContext.Provider value={{
    state: visibleState, now, provider, feedback, apiHealth, setApiHealth,
    analyzingCapture: analyzingCaptureCount > 0, captureAndAnalyze, change, run, notify, dismiss, persistenceError,
  }}>{children}</FarmContext.Provider>
}
