import type { AutomationCommand } from '../types/farm'
import { ConfirmationDialog } from './kit'

export function ManualConfirmation({ actuator, close, start }: { actuator: AutomationCommand['actuator']; close(): void; start(): void }) {
  const pump = actuator === 'pump'
  return <ConfirmationDialog title={pump ? 'Start watering?' : 'Dispense fertilizer?'} description={pump ? 'Run the simulated pump using the configured runtime. HarvestGuard will check the reservoir, sensors and controller before starting.' : 'Run the simulated dispenser using the configured dosage. HarvestGuard will verify the sensors and controller before starting.'} confirmLabel={pump ? 'Start watering' : 'Dispense fertilizer'} onCancel={close} onConfirm={() => { start(); close() }} />
}
