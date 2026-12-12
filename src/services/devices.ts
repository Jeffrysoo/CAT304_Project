import { DEVICES } from '../data/farm'
import type { Connection, DeviceId, FarmState } from '../types/farm'

export function deviceConnection(state: FarmState, id: DeviceId): Connection {
  const type = DEVICES[id].type
  if (!state.settings.demo) {
    const live = state.liveHardware?.devices?.[id]?.connection
    if (live !== 'online') return 'offline'
    if ((type === 'Sensor' || type === 'Actuator') && state.liveHardware?.devices?.controller?.connection !== 'online') {
      return 'offline'
    }
    return 'online'
  }
  if ((type === 'Sensor' || type === 'Actuator') && state.devices.controller.connection !== 'online') {
    return 'offline'
  }
  return state.devices[id].connection === 'online' ? 'online' : 'offline'
}
