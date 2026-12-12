import { useState } from 'react'
import { useFarm } from '../hooks/useFarm'
import { sendHardwareCommand } from '../services/hardwareApi'
import { validateSafety } from '../services/safety'
import type { AutomationCommand } from '../types/farm'

export function useActuator() {
  const { state, now, provider, run } = useFarm()
  const [pending, setPending] = useState<AutomationCommand['actuator'] | null>(null)
  const decision = (actuator: AutomationCommand['actuator']) => validateSafety(state, { actuator, action: 'start', source: 'manual', requestedAt: now })
  const execute = (actuator: AutomationCommand['actuator'], action: AutomationCommand['action']) => {
    run((current, at) => provider.actuators.execute(current, { actuator, action, source: 'manual', requestedAt: at }))
    if (!state.settings.demo) {
      void sendHardwareCommand({
        actuator,
        action,
        duration_sec: actuator === 'pump' ? state.settings.irrigation.runtime : undefined,
        dosage_ml: actuator === 'dispenser' ? state.settings.fertilizer.dosage : undefined,
      })
    }
  }
  return { pending, setPending, decision, execute }
}
