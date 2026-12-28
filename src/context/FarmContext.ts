import { createContext } from 'react'
import type { useCloudSensors } from '../hooks/useCloudSensors'
import type { DiseaseApiHealth } from '../services/diseaseApi'
import type { FarmState, Outcome } from '../types/farm'
import type { FarmProvider } from '../services/provider'

export interface Feedback { text: string; ok: boolean }
export const FarmContext = createContext<{
  state: FarmState
  cloudSensors: ReturnType<typeof useCloudSensors>
  now: number
  provider: FarmProvider
  feedback: Feedback | null
  apiHealth: DiseaseApiHealth
  setApiHealth(next: DiseaseApiHealth): void
  analyzingCapture: boolean
  captureAndAnalyze(): Promise<void>
  deleteSnapshot(id: string): Promise<boolean>
  change(operation: (state: FarmState, now: number) => FarmState, message?: string): void
  run(operation: (state: FarmState, now: number) => Outcome): void
  notify(message: string, ok?: boolean): void
  dismiss(): void
  persistenceError: boolean
} | null>(null)
