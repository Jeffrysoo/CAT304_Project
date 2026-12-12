import { DEVICES } from '../data/farm'
import type { Connection, DeviceId, FarmState } from '../types/farm'

export function deviceConnection(state: FarmState, id: DeviceId): Connection {
  if (!state.settings.demo) return 'offline'
  const type = DEVICES[id].type
  if ((type === 'Sensor' || type === 'Actuator') && state.devices.controller.connection !== 'online') {
    return 'offline'
  }
  return state.devices[id].connection === 'online' ? 'online' : 'offline'
}
