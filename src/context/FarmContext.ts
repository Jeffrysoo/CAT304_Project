import { createContext } from 'react'
import type { FarmState, Outcome } from '../types/farm'
import type { FarmProvider } from '../services/provider'

export interface Feedback { text: string; ok: boolean }
export const FarmContext = createContext<{
  state: FarmState
  now: number
  provider: FarmProvider
  feedback: Feedback | null
  change(operation: (state: FarmState, now: number) => FarmState, message?: string): void
  run(operation: (state: FarmState, now: number) => Outcome): void
  notify(message: string, ok?: boolean): void
  dismiss(): void
  persistenceError: boolean
} | null>(null)
