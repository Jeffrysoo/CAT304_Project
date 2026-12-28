import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { SENSORS } from '../data/farm'
import { analyze, applyAnalysisResults } from '../services/analysis'
import { addLiveSnapshot, cameraOnline, captureLiveCameraSnapshot, deleteSharedSnapshot, isSnapshotDeleted, removeSnapshot } from '../services/camera'
import { checkDiseaseApiHealth, detectNewCapture, HAS_BACKEND_API, predictSnapshotWithApi, type DiseaseApiHealth } from '../services/diseaseApi'
import { createFarm, demoImageInput, restartFarm, selectVisibleFarmState } from '../services/farm'
import {
  applyLiveHardware,
  fetchHardwareTelemetry,
  forwardRemoteCommandToLocalGateway,
  hasOnlineLiveDevice,
  isFreshLiveSnapshot,
  isLocalGatewayConnected,
  mergeDeviceLastSeen,
  setLocalGatewayConnected,
  syncHardwareConfig,
} from '../services/hardwareApi'
import { demoProvider, type FarmProvider as Provider } from '../services/provider'
import { findDeletedCloudSnapshots, isCloudSnapshot, isSupabaseConfigured, loadSupabaseHydration, markRemoteCommandDispatched, saveActivityRecordsToSupabase, saveAnalysesToSupabase, saveAlertsToSupabase, saveDeviceStatusToSupabase, saveFarmSettingsToSupabase, subscribeToSupabaseRealtime, uploadSnapshotToSupabase } from '../services/supabase'
import { mergeAlert } from '../services/notifications'
import { sameForecastLocation } from '../services/weather'
import { fetchLiveForecast } from '../services/weatherApi'
import { sensorIds, type FarmState, type LiveHardwareSnapshot, type Outcome, type Settings, type Snapshot } from '../types/farm'
import { FarmContext, type Feedback } from './FarmContext'
import { mergeSensorSamples, useCloudSensors } from '../hooks/useCloudSensors'

function sharedSettingsJson(settings: Settings): string {
  const { demo: _demo, ...shared } = settings
  void _demo
  return JSON.stringify(shared)
}

export function FarmProvider({ children, provider = demoProvider }: { children: ReactNode; provider?: Provider }) {
  const cloudSensors = useCloudSensors()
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
  const snapshotUploads = useRef(new Map<string, Promise<void>>())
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
      const refreshSharedDeletions = async () => {
        const cachedIds = current.current.snapshots.filter(isCloudSnapshot).map(item => item.id)
        const deletedIds = await findDeletedCloudSnapshots(cachedIds, controller.signal)
        if (!controller.signal.aborted) {
          applyState(deletedIds.reduce((farm, id) => removeSnapshot(farm, id, true), current.current))
        }
      }
      void refreshSharedDeletions()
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
        const remoteSnapshots = hydrated.snapshots.filter(item => !isSnapshotDeleted(prev, item.id))
        const snapshots = mergeById(remoteSnapshots, prev.snapshots, 24).sort((a, b) => b.at - a.at)
        const alertMap = new Map(prev.alerts.map(item => [item.id, item]))
        for (const item of hydrated.alerts) alertMap.set(item.id, mergeAlert(alertMap.get(item.id), item))
        const alerts = [...alertMap.values()].sort((a, b) => b.at - a.at).slice(0, 1000)
        const records = mergeById(hydrated.records, prev.records, 400).sort((a, b) => b.at - a.at)

        for (const item of analyses) syncedAnalysisIds.current.add(item.id)
        for (const item of records) syncedRecordIds.current.add(item.id)
        for (const item of alerts) syncedAlertState.current.set(item.id, `${item.read}|${item.acknowledged}|${Boolean(item.resolved)}`)
        for (const item of snapshots) analyzedSnapshotIds.current.add(item.id)
        if (hydrated.settings) lastSyncedSettingsJson.current = sharedSettingsJson(hydrated.settings)
        const nowMs = Date.now()
        const hydratedRemote = hydrated.liveHardware
        if (hydratedRemote) remoteHardwareRef.current = hydratedRemote

        const nextSettings = hydrated.settings ? { ...hydrated.settings, demo: prev.settings.demo } : prev.settings
        let nextState: FarmState = {
          ...prev,
          settings: nextSettings,
          devices: mergeDeviceLastSeen(prev.devices, hydratedRemote),
          analyses,
          snapshots,
          alerts,
          records,
        }
        if (!nextSettings.demo && !isLocalGatewayConnected() && isFreshLiveSnapshot(hydratedRemote, nowMs, 90_000)) {
          nextState = applyLiveHardware(nextState, hydratedRemote, nowMs, false, false)
        }
        applyState(nextState)
      })

      const upsertById = <T extends { id: string; at: number }>(list: T[], item: T, max: number) =>
        [item, ...list.filter(existing => existing.id !== item.id)].sort((a, b) => b.at - a.at).slice(0, max)

      unsubscribeRealtime = subscribeToSupabaseRealtime({
        onSettings: incoming => {
          const json = sharedSettingsJson(incoming)
          if (json === lastSyncedSettingsJson.current) return
          lastSyncedSettingsJson.current = json
          const prev = current.current
          if (sharedSettingsJson(prev.settings) === json) return
          applyState({ ...prev, settings: { ...incoming, demo: prev.settings.demo } })
        },
        onDeviceStatus: snapshot => {
          remoteHardwareRef.current = snapshot
          const prev = current.current
          if (!prev.settings.demo && !isLocalGatewayConnected()) {
            applyState(applyLiveHardware(prev, snapshot, Date.now(), false, false))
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
          const prev = current.current
          if (isSnapshotDeleted(prev, item.id)) return
          analyzedSnapshotIds.current.add(item.id)
          applyState({ ...prev, snapshots: upsertById(prev.snapshots, item, 24) })
        },
        onSnapshotDeleted: id => applyState(removeSnapshot(current.current, id, true)),
        onSubscribed: () => { void refreshSharedDeletions() },
        onAlert: item => {
          const prev = current.current
          const existing = prev.alerts.find(a => a.id === item.id)
          const merged = mergeAlert(existing, item)
          syncedAlertState.current.set(merged.id, `${merged.read}|${merged.acknowledged}|${Boolean(merged.resolved)}`)
          applyState({ ...prev, alerts: upsertById(prev.alerts, merged, 1000) })
        },
        onRecord: item => {
          syncedRecordIds.current.add(item.id)
          const prev = current.current
          applyState({ ...prev, records: upsertById(prev.records, item, 400) })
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
        applyState(applyLiveHardware(current.current, null, Date.now(), false, false))
      }
      return
    }
    const controller = new AbortController()
    const applyFallbackOrOffline = (nowMs: number) => {
      const wasLocalGateway = isLocalGatewayConnected()
      setLocalGatewayConnected(false)
      const remote = remoteHardwareRef.current
      if (isFreshLiveSnapshot(remote, nowMs, 90_000)) {
        applyState(applyLiveHardware(current.current, remote, nowMs, false, false))
      } else {
        applyState(applyLiveHardware(current.current, null, nowMs, false, wasLocalGateway))
      }
    }
    const poll = () => {
      void fetchHardwareTelemetry(controller.signal)
        .then(snapshot => {
          if (controller.signal.aborted) return
          const nowMs = Date.now()
          if (hasOnlineLiveDevice(snapshot)) {
            setLocalGatewayConnected(true)
            applyState(applyLiveHardware(current.current, snapshot, nowMs, true, true))
            if (isSupabaseConfigured()) {
              void saveDeviceStatusToSupabase(snapshot)
            }
          } else {
            const mergedDevices = mergeDeviceLastSeen(current.current.devices, snapshot)
            if (mergedDevices !== current.current.devices) {
              applyState({ ...current.current, devices: mergedDevices })
            }
            applyFallbackOrOffline(nowMs)
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            applyFallbackOrOffline(Date.now())
          }
        })
    }
    if (!HAS_BACKEND_API) {
      applyFallbackOrOffline(Date.now())
      return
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
    if (state.settings.demo || !HAS_BACKEND_API) return
    const timer = window.setTimeout(() => {
      void syncHardwareConfig(current.current)
    }, 400)
    return () => window.clearTimeout(timer)
  }, [state.settings, state.weather.live])

  useEffect(() => {
    if (!isSupabaseConfigured() || !hydratedRef.current) return
    const json = sharedSettingsJson(state.settings)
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
      return item.live === true && !item.simulated && !item.uncertain
    })
    if (newAnalyses.length > 0) void saveAnalysesToSupabase(newAnalyses)

    const newRecords = state.records.filter(item => {
      if (syncedRecordIds.current.has(item.id)) return false
      syncedRecordIds.current.add(item.id)
      return item.live === true && !item.simulated && !item.uncertain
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
  const deleteSnapshot = async (id: string): Promise<boolean> => {
    const snapshot = current.current.snapshots.find(item => item.id === id)
    if (!snapshot) return true
    const shared = isCloudSnapshot(snapshot) || Boolean(snapshot.live && isSupabaseConfigured())
    try {
      if (shared) {
        await snapshotUploads.current.get(id)
        await deleteSharedSnapshot(snapshot)
      }
    } catch (error) {
      const message = error instanceof Error && error.name === 'Error' ? error.message : 'Could not reach the local backend. Try again.'
      notify(message, false)
      return false
    }
    applyState(removeSnapshot(current.current, id, shared))
    if (snapshot.imageUrl?.startsWith('blob:')) URL.revokeObjectURL(snapshot.imageUrl)
    notify(shared ? 'Image deleted from the shared gallery.' : 'Image deleted from this gallery.')
    return true
  }
  const captureAndAnalyze = useCallback(async () => {
    if (!cameraOnline(current.current)) {
      notify('The camera is currently unavailable.', false)
      return
    }
    if (!HAS_BACKEND_API) {
      if (current.current.settings.demo) {
        const at = Date.now()
        const result = provider.camera.capture(current.current, at, 'Manual control')
        commit(result.state, 'manual')
        setNow(at)
        notify(result.ok ? 'Demo camera image captured.' : result.message, result.ok)
      } else {
        notify('Live camera capture requires a local ESP32-CAM gateway.', false)
      }
      return
    }
    const signal = abortRef.current?.signal
    try {
      const captured = await captureLiveCameraSnapshot(signal)
      if (signal?.aborted) {
        if (captured.imageUrl.startsWith('blob:')) URL.revokeObjectURL(captured.imageUrl)
        return
      }
      const next = addLiveSnapshot(current.current, captured.imageUrl, captured.filename, captured.at, 'Manual control')
      const addedSnapshot = next.snapshots[0]
      commit(next, 'manual')
      setNow(captured.at)
      notify('ESP32-CAM image captured.')
      if (isSupabaseConfigured() && addedSnapshot) {
        const uploads = snapshotUploads.current
        const upload = uploadSnapshotToSupabase(captured.blob, addedSnapshot).then(publicUrl => {
          if (!publicUrl || signal?.aborted) return
          const prev = current.current
          applyState({
            ...prev,
            snapshots: prev.snapshots.map(item => (item.id === addedSnapshot.id ? { ...item, imageUrl: publicUrl } : item)),
          })
          if (captured.imageUrl.startsWith('blob:')) URL.revokeObjectURL(captured.imageUrl)
        }).finally(() => {
          uploads.delete(addedSnapshot.id)
        })
        uploads.set(addedSnapshot.id, upload)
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
  const visibleState = useMemo(() => {
    const visible = selectVisibleFarmState(state)
    let next = cloudSensors.samples.length === 0 ? visible : { ...visible, samples: mergeSensorSamples(visible.samples, cloudSensors.samples) }
    if (!next.settings.demo) {
      let devicesChanged = false
      const devices = { ...next.devices }
      let maxSensorAt = 0
      for (const id of sensorIds) {
        const at = cloudSensors.latest[id]?.at
        if (typeof at !== 'number') continue
        if (at > maxSensorAt) maxSensorAt = at
        const devId = SENSORS[id].device
        if (at > (devices[devId].lastSeen ?? 0)) {
          devices[devId] = { ...devices[devId], lastSeen: at }
          devicesChanged = true
        }
      }
      if (maxSensorAt > (devices.controller.lastSeen ?? 0)) {
        devices.controller = { ...devices.controller, lastSeen: maxSensorAt }
        devicesChanged = true
      }
      if (devicesChanged) next = { ...next, devices }
    }
    return next
  }, [state, cloudSensors.samples, cloudSensors.latest])
  return <FarmContext.Provider value={{
    state: visibleState, cloudSensors, now, provider, feedback, apiHealth, setApiHealth,
    analyzingCapture: analyzingCaptureCount > 0, captureAndAnalyze, deleteSnapshot, change, run, notify, dismiss, persistenceError,
  }}>{children}</FarmContext.Provider>
}
