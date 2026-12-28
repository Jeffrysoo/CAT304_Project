import { MINUTE } from '../data/farm'
import type { FarmState, Outcome, Snapshot } from '../types/farm'
import { makeId } from '../utils/format'
import { deviceConnection } from './devices'
import { DISEASE_API_URL } from './diseaseApi'
import { record } from './history'

export const cameraOnline = (state: FarmState) => deviceConnection(state, 'camera') === 'online'
export const cameraStreamUrl = `${DISEASE_API_URL.replace(/\/+$/, '')}/camera/stream`

export function isSnapshotDeleted(state: FarmState, id: string): boolean {
  return state.deletedSharedSnapshotIds?.includes(id) ?? false
}

export function removeSnapshot(state: FarmState, id: string, shared = false): FarmState {
  const snapshot = state.snapshots.find(item => item.id === id)
  const rememberDeletion = (shared || snapshot?.live) && !isSnapshotDeleted(state, id)
  if (!snapshot && !rememberDeletion) return state
  return {
    ...state,
    snapshots: snapshot ? state.snapshots.filter(item => item.id !== id) : state.snapshots,
    deletedSharedSnapshotIds: rememberDeletion ? [...(state.deletedSharedSnapshotIds ?? []), id] : state.deletedSharedSnapshotIds,
  }
}

export async function deleteSharedSnapshot(snapshot: Snapshot): Promise<void> {
  const query = new URLSearchParams({ filename: snapshot.filename ?? 'esp32-capture.jpg' })
  const res = await fetch(`${DISEASE_API_URL.replace(/\/+$/, '')}/camera/snapshots/${encodeURIComponent(snapshot.id)}?${query}`, {
    method: 'DELETE',
    headers: { 'X-HarvestGuard-Action': 'delete-snapshot' },
    signal: AbortSignal.timeout(30_000),
  })
  if (res.status === 204) return
  const body = await res.json().catch(() => null)
  throw new Error(typeof body?.detail === 'string' ? body.detail : 'Could not delete the shared image. Check the local backend and try again.')
}

export interface CameraProvider {
  capture(state: FarmState, now: number, source?: 'Manual control' | 'Automation'): Outcome
  refresh(state: FarmState, now: number): Outcome
  streamUrl?(): string | undefined
}
export const demoCamera: CameraProvider = {
  capture(state, now, source = 'Manual control') {
    if (!state.settings.demo) return { state, ok: false, message: 'Enable Demo Mode to capture images.' }
    if (!cameraOnline(state)) return { state, ok: false, message: 'The camera is currently unavailable.' }
    const image = ((state.snapshots[0]?.image ?? -1) + 1) % 2
    const snapshot = { id: makeId('image', now), at: now, image }
    const updated: FarmState = {
      ...state, snapshots: [snapshot, ...state.snapshots].slice(0, 24), lastCameraTick: now,
      devices: { ...state.devices, camera: { ...state.devices.camera, lastSeen: now } },
    }
    return { state: record(updated, { at: now, type: 'camera', value: 'Snapshot', status: 'Captured', source, description: 'Plant image captured.' }), ok: true, message: 'Image captured.' }
  },
  refresh(state, now) {
    if (!state.settings.demo || !cameraOnline(state)) return { state, ok: false, message: 'An active camera connection is required to refresh.' }
    return { state: { ...state, devices: { ...state.devices, camera: { ...state.devices.camera, lastSeen: now } } }, ok: true, message: 'Camera status and saved snapshots are current.' }
  },
}
export function addLiveSnapshot(
  state: FarmState,
  imageUrl: string,
  filename: string,
  now: number,
  source: 'Manual control' | 'Automation' = 'Manual control',
): FarmState {
  const snapshot = { id: makeId('image', now), at: now, image: 0, imageUrl, filename, live: true }
  const updated: FarmState = {
    ...state,
    snapshots: [snapshot, ...state.snapshots].slice(0, 24),
    lastCameraTick: now,
    devices: { ...state.devices, camera: { ...state.devices.camera, lastSeen: now } },
  }
  return record(updated, { at: now, type: 'camera', value: 'Snapshot', status: 'Captured', source, description: 'ESP32-CAM image captured.', live: true })
}

export async function captureLiveCameraSnapshot(signal?: AbortSignal): Promise<{ blob: Blob; filename: string; imageUrl: string; at: number }> {
  const res = await fetch(`${DISEASE_API_URL.replace(/\/+$/, '')}/camera/capture`, { method: 'POST', signal })
  if (!res.ok) {
    const detail = await res.json().catch(() => ({} as { detail?: string }))
    throw new Error(detail.detail ?? `Camera capture error (${res.status})`)
  }
  const blob = await res.blob()
  const filename = res.headers.get('X-Capture-Filename') || 'esp32-capture.jpg'
  const atHeader = Number(res.headers.get('X-Capture-Timestamp'))
  const at = Number.isFinite(atHeader) && atHeader > 0 ? atHeader : Date.now()
  const imageUrl = URL.createObjectURL(blob)
  return { blob, filename, imageUrl, at }
}

export function periodicCamera(state: FarmState, now: number) {
  if (now - state.lastCameraTick < state.settings.cameraInterval * MINUTE || !cameraOnline(state)) return state
  return demoCamera.capture(state, now, 'Automation').state
}
