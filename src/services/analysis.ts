import type { AnalysisInput, AnalysisResult, FarmState } from '../types/farm'
import { makeId } from '../utils/format'
import { record } from './history'
import { addAlert, resolveCondition } from './notifications'
import { getReading } from './sensors'

export interface AnalysisProvider { diagnose(state: FarmState, input: AnalysisInput, now: number, scenario?: 'possible'): AnalysisResult[] }

export const demoAnalysis: AnalysisProvider = {
  diagnose(state, input, now, scenario) {
    const tooSmall = input.width < 224 || input.height < 224
    const moisture = getReading(state, 'moisture', now)
    const possible = !tooSmall && (scenario === 'possible' || (input.bytes > 0 && (input.bytes + input.width) % 4 === 0))
    const freshnessIndex = tooSmall ? 3 : moisture !== null && moisture < 15 ? 2 : moisture !== null && moisture < 28 ? 1 : 0
    return [
      { id: makeId('freshness', now), kind: 'freshness', label: state.settings.freshnessLabels[freshnessIndex], score: [96, 72, 44, null][freshnessIndex], at: now, source: input.source, attention: freshnessIndex === 1 || freshnessIndex === 2,
        explanation: ['Foliage appears fresh and healthy.', 'Early signs of wilting detected.', 'Visible wilting detected; check soil moisture and irrigation.', 'Use a clearer, larger image to try again.'][freshnessIndex] },
      { id: makeId('disease', now), kind: 'disease', label: tooSmall ? 'Unable to Analyze' : possible ? 'Possible Disease' : 'Healthy', score: tooSmall ? null : possible ? 81 : 96, at: now, source: input.source, attention: possible,
        explanation: tooSmall ? 'Use a well-lit photo at least 224 × 224 pixels.' : possible ? 'Inspect the plant in person and take a clear photo of affected leaves for comparison.' : 'Continue routine visual checks and capture another image if plant appearance changes.' },
    ]
  },
}

export function applyAnalysisResults(
  state: FarmState,
  results: AnalysisResult[],
  now: number,
  historySource: FarmState['records'][number]['source'] = 'Demo analysis',
  live = false,
): FarmState {
  const isAi = historySource === 'AI model'
  return results.reduce((next, result) => {
    const isLive = result.live ?? live
    const key = `analysis-${result.kind}`
    const simulated = result.simulated === true
    const recordValue = simulated
      ? (result.plantConfidence !== undefined ? `${result.plantConfidence.toFixed(1)}% plant match` : result.label)
      : (result.score ?? result.label)
    const updated = record({ ...next, analyses: [{ ...result, live: isLive }, ...next.analyses].slice(0, 150) }, {
      at: now,
      type: result.kind,
      value: recordValue,
      status: result.label,
      source: simulated ? 'Demo analysis' : historySource,
      description: result.explanation,
      live: isLive,
      ...(simulated ? { simulated: true } : {}),
      ...(result.uncertain ? { uncertain: true } : {}),
    })
    if (simulated || result.uncertain) return updated
    if (!result.attention) return result.score === null ? updated : resolveCondition(updated, key)
    return addAlert(updated, {
      key,
      category: result.kind === 'disease' ? 'Disease' : 'Freshness',
      title: result.kind === 'disease' ? 'Possible plant disease' : 'Plant freshness needs attention',
      description: `${isAi ? 'AI model' : 'Demo analysis'}. ${result.explanation}`,
      severity: 'warning',
      at: now,
      route: '/plant-health',
      live: isLive,
    })
  }, state)
}

export function analyze(state: FarmState, input: AnalysisInput, now: number, scenario?: 'possible', provider: AnalysisProvider = demoAnalysis): FarmState {
  if (!state.settings.demo) return state
  return applyAnalysisResults(state, provider.diagnose(state, input, now, scenario), now, 'Demo analysis')
}
