import type { AnalysisResult, FarmState } from '../types/farm'
import { record } from './history'
import { addAlert, resolveCondition } from './notifications'

export const isAiAnalysis = (result: AnalysisResult) => result.origin === undefined ? result.source.startsWith('AI model · ') : result.origin === 'ai'

export function applyAnalysisResults(
  state: FarmState,
  results: AnalysisResult[],
  now: number,
): FarmState {
  return results.reduce((next, result) => {
    const key = result.kind === 'freshness' ? 'analysis-freshness-ai' : `analysis-${result.kind}`
    const analysis: AnalysisResult = { ...result, origin: 'ai' }
    const updated = record({ ...next, analyses: [analysis, ...next.analyses].slice(0, 150) }, {
      at: now, type: result.kind, value: result.score ?? result.label, status: result.label, source: 'AI model', description: result.explanation,
    })
    if (!result.attention) return result.score === null ? updated : resolveCondition(updated, key)
    return addAlert(updated, {
      key,
      category: result.kind === 'disease' ? 'Disease' : 'Freshness',
      title: result.kind === 'disease' ? 'Possible plant disease' : 'Plant freshness needs attention',
      description: `AI model. ${result.explanation}`,
      severity: 'warning',
      at: now,
      route: '/plant-health',
    })
  }, state)
}
