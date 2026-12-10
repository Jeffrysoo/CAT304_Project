import { useState } from 'react'
import { useFarm } from '../hooks/useFarm'
import { validateSafety } from '../services/safety'
import type { AutomationCommand } from '../types/farm'

export function useActuator() {
  const { state, now, provider, run } = useFarm()
  const [pending, setPending] = useState<AutomationCommand['actuator'] | null>(null)
  const decision = (actuator: AutomationCommand['actuator']) => validateSafety(state, { actuator, action: 'start', source: 'manual', requestedAt: now })
  const execute = (actuator: AutomationCommand['actuator'], action: AutomationCommand['action']) =>
    run((current, at) => provider.actuators.execute(current, { actuator, action, source: 'manual', requestedAt: at }))
  return { pending, setPending, decision, execute }
}
