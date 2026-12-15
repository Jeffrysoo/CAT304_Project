import { ConfirmationDialog } from './kit'

export function ManualConfirmation({ close, start }: { close(): void; start(): void }) {
  return <ConfirmationDialog title="Start watering?" description="Run the water pump using the configured runtime. HarvestGuard will check the reservoir, sensors and controller before starting." confirmLabel="Start Watering" onCancel={close} onConfirm={() => { start(); close() }} />
}
