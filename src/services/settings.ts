import type { FarmState } from '../types/farm'

// Keep the original key so existing settings and history survive the rename.
const KEY = 'florasync.farm.v1'
const MAX_SAVED_SAMPLES = 12_000

export interface SettingsRepository { load(): FarmState | null; save(state: FarmState): boolean }
export const localSettings: SettingsRepository = {
  load() {
    try {
      const raw = localStorage.getItem(KEY)
      const state = raw ? JSON.parse(raw) as FarmState : null
      return state?.version === 1 && state.settings && state.sensors && state.devices && Array.isArray(state.samples) ? state : null
    } catch {
      return null
    }
  },
  save(state) {
    try {
      const split = Math.max(0, state.samples.length - 1500)
      const old = state.samples.slice(0, split)
      const stride = Math.max(1, Math.ceil(old.length / (MAX_SAVED_SAMPLES - 1500)))
      const samples = [...old.filter((_, index) => index % stride === 0), ...state.samples.slice(split)]
      localStorage.setItem(KEY, JSON.stringify({ ...state, samples }))
      return true
    } catch {
      return false
    }
  },
}
