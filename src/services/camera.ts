import { MINUTE } from '../data/farm'
import type { FarmState, Outcome } from '../types/farm'
import { makeId } from '../utils/format'
import { deviceConnection } from './devices'
import { record } from './history'

export const cameraOnline = (state: FarmState) => deviceConnection(state, 'camera') === 'online'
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
export function periodicCamera(state: FarmState, now: number) {
  if (now - state.lastCameraTick < state.settings.cameraInterval * MINUTE || !cameraOnline(state)) return state
  return demoCamera.capture(state, now, 'Automation').state
}
