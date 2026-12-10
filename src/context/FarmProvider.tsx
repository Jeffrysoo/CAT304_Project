import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createFarm, restartFarm } from '../services/farm'
import { demoProvider, type FarmProvider as Provider } from '../services/provider'
import type { FarmState, Outcome } from '../types/farm'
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
  const notify = useCallback((text: string, ok = true) => setFeedback({ text, ok }), [])
  const dismiss = useCallback(() => setFeedback(null), [])
  const commit = useCallback((next: FarmState) => {
    if (next === current.current) return
    current.current = next
    setState(next)
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const at = Date.now()
      setNow(at)
      commit(provider.advance(current.current, at))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [commit, provider])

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
    commit(operation(current.current, at))
    setNow(at)
    if (message) notify(message)
  }
  const run = (operation: (state: FarmState, at: number) => Outcome) => {
    const at = Date.now()
    const result = operation(current.current, at)
    commit(result.state)
    setNow(at)
    notify(result.message, result.ok)
  }
  return <FarmContext.Provider value={{ state, now, provider, feedback, change, run, notify, dismiss, persistenceError }}>{children}</FarmContext.Provider>
}
