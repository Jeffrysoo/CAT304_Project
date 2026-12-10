import { DAY } from '../data/farm'
import type { AutomationCommand, FarmState, FertilizerSchedule, Outcome } from '../types/farm'
import { actuatorAvailable, validateSafety } from './safety'
import { record } from './history'
import { addAlert } from './notifications'

const DISPENSE_MS = 4000
const SCHEDULE_WINDOW = 30 * 60_000

function dueTime(schedule: FertilizerSchedule, state: FarmState, now: number) {
  const interval = schedule.everyDays * DAY
  const last = state.fertilizerRuns[schedule.id]
  const reference = Math.max(schedule.start, now - SCHEDULE_WINDOW, last ?? 0)
  let at = schedule.start + Math.ceil((reference - schedule.start) / interval) * interval
  if (last !== undefined && at <= last) at += interval
  return at
}

export function nextFertilization(state: FarmState, now: number) {
  if (!state.settings.fertilizer.enabled) return null
  const schedule = state.settings.fertilizer.schedules
    .map(item => ({ id: item.id, at: dueTime(item, state, now) }))
    .sort((a, b) => a.at - b.at)[0]
  return schedule ?? null
}

export function startFertilizing(state: FarmState, now: number, source: AutomationCommand['source'], scheduleId?: string): Outcome {
  const check = validateSafety(state, { actuator: 'dispenser', action: 'start', source, requestedAt: now })
  if (!check.allowed) return { state, ok: false, message: check.message }
  const updated: FarmState = {
    ...state, dispenser: { startedAt: now, endsAt: now + DISPENSE_MS, updatedAt: now, source, amount: 0, dosage: state.settings.fertilizer.dosage, scheduleId },
    fertilizerRuns: scheduleId ? { ...state.fertilizerRuns, [scheduleId]: now } : state.fertilizerRuns,
  }
  return { state: record(updated, { at: now, type: 'fertilizer', value: 'Started', source: source === 'manual' ? 'Manual control' : 'Automation', status: 'Running', description: 'Demo fertilizer cycle started.' }), ok: true, message: 'Simulated fertilizer dispensing started.' }
}

export function stopFertilizing(state: FarmState, now: number, reason: string, manual = false): Outcome {
  const available = actuatorAvailable(state, 'dispenser')
  const message = available ? 'Simulated dispenser is off.' : 'Simulation stopped. Dispenser status is unavailable while the connection is down.'
  if (!state.dispenser) {
    const updated = manual ? record(state, { at: now, type: 'fertilizer', value: 'Stop requested', source: 'Manual control', status: available ? 'Already idle' : 'Unavailable', description: message }) : state
    return { state: updated, ok: true, message }
  }
  const amount = Number(state.dispenser.amount.toFixed(2))
  const updated = record({ ...state, dispenser: null, lastFertilizing: amount > 0 ? now : state.lastFertilizing }, {
    at: now, type: 'fertilizer', value: amount, status: 'Estimated', source: manual || state.dispenser.source === 'manual' ? 'Manual control' : 'Automation', description: `${reason} Estimated dosage in mL. ${message}`,
  })
  return { state: addAlert(updated, { category: 'Fertilization', title: 'Fertilizer cycle ended', description: `${reason} Estimated dosage: ${amount} mL.`, severity: 'info', at: now, route: '/automation' }), ok: true, message }
}

export function tickFertilization(state: FarmState, now: number) {
  const run = state.dispenser
  if (run) {
    const check = validateSafety(state, { actuator: 'dispenser', action: 'start', source: run.source, requestedAt: now }, true)
    if (!check.allowed) return stopFertilizing(state, now, check.message).state
    const until = Math.min(now, run.endsAt)
    const elapsed = Math.max(0, until - run.startedAt)
    const updated = { ...state, dispenser: { ...run, updatedAt: until, amount: elapsed / DISPENSE_MS * (run.dosage ?? 0) } }
    return now >= run.endsAt ? stopFertilizing(updated, now, 'Scheduled dosage completed.').state : updated
  }
  const eligible = nextFertilization(state, now)
  return eligible && eligible.at <= now ? startFertilizing(state, now, 'automatic', eligible.id).state : state
}
