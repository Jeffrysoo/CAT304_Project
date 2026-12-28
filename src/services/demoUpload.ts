import type { AnalysisResult } from '../types/farm'
import { makeId } from '../utils/format'
import { formatDiseaseResult, predictFreshnessWithApi, requestDisease } from './diseaseApi'
import { compareLeaf, type LeafPreview } from './twoPlantDemo'

export const CROP_THRESHOLD = 0.50

export type UploadPreview =
  | (Extract<LeafPreview, { kind: 'match' }> & {
      cropPercent: number
      freshness: AnalysisResult | null
      freshnessError?: string
    })
  | {
      kind: 'uncertain'
      candidate: string
      cropPercent: number
      disease: AnalysisResult
      freshness: AnalysisResult | null
      freshnessError?: string
    }

type Outcome =
  | { kind: 'crop'; results: AnalysisResult[]; diseaseError?: string; freshnessError?: string }
  | UploadPreview

// Both upload actions share this route in Live and Demo Mode. Freshness runs
// concurrently for every valid image, and network errors are never treated as
// ornamental plants or saved as predictions.
export async function routeUpload(
  file: File, filename: string, now: number, signal: AbortSignal, compare = compareLeaf,
): Promise<Outcome> {
  signal.throwIfAborted()
  const [freshnessOutcome, diseaseOutcome] = await Promise.allSettled([
    predictFreshnessWithApi(file, filename, now, signal),
    requestDisease(file, filename, signal),
  ])
  signal.throwIfAborted()

  const freshness = freshnessOutcome.status === 'fulfilled' ? freshnessOutcome.value : null
  const freshnessError = freshnessOutcome.status === 'rejected'
    ? (freshnessOutcome.reason instanceof Error ? freshnessOutcome.reason.message : 'Freshness analysis unavailable.')
    : undefined

  if (diseaseOutcome.status === 'rejected') {
    if (freshness) {
      const diseaseError = diseaseOutcome.reason instanceof Error
        ? diseaseOutcome.reason.message
        : 'Disease analysis unavailable.'
      return { kind: 'crop', results: [freshness], diseaseError }
    }
    throw diseaseOutcome.reason
  }

  const data = diseaseOutcome.value
  const candidate = data?.status === 'ok' ? data.prediction
    : data?.status === 'uncertain' ? data.top_candidate : null
  if (!candidate || !Number.isFinite(candidate.confidence) || candidate.confidence < 0 || candidate.confidence > 1 ||
      typeof candidate.crop !== 'string' || !candidate.crop.trim() ||
      typeof candidate.condition !== 'string' || !candidate.condition.trim() || typeof candidate.healthy !== 'boolean') {
    if (freshness) {
      return { kind: 'crop', results: [freshness], diseaseError: 'Invalid V8.3 prediction.' }
    }
    throw new Error('Invalid V8.3 prediction.')
  }

  if (candidate.confidence < CROP_THRESHOLD) {
    const cropPercent = Number((candidate.confidence * 100).toFixed(2))
    try {
      const match = await compare(file, signal)
      signal.throwIfAborted()
      if (match.kind === 'match') {
        return { ...match, cropPercent, freshness, ...(freshnessError ? { freshnessError } : {}) }
      }
    } catch {
      // Failed image decoding or comparison leaves the original prediction available.
      signal.throwIfAborted()
    }
    const candidateLabel = candidate.crop + ' · ' + (candidate.healthy ? 'Healthy' : candidate.condition)
    return {
      kind: 'uncertain',
      cropPercent,
      candidate: candidateLabel,
      disease: formatUncertainResult(candidateLabel, cropPercent, filename, now, data.message ?? undefined),
      freshness,
      ...(freshnessError ? { freshnessError } : {}),
    }
  }

  // A stricter server threshold can veto a live save even above the routing cutoff.
  if (data.status === 'uncertain') {
    const cropPercent = Number((candidate.confidence * 100).toFixed(2))
    const candidateLabel = candidate.crop + ' · ' + (candidate.healthy ? 'Healthy' : candidate.condition)
    return {
      kind: 'uncertain',
      cropPercent,
      candidate: candidateLabel,
      disease: formatUncertainResult(candidateLabel, cropPercent, filename, now, data.message ?? undefined),
      freshness,
      ...(freshnessError ? { freshnessError } : {}),
    }
  }
  const disease = formatDiseaseResult(data, filename, now)
  return {
    kind: 'crop',
    results: freshness ? [freshness, disease] : [disease],
    ...(freshnessError ? { freshnessError } : {}),
  }
}

export function formatUncertainResult(
  candidate: string,
  cropPercent: number,
  filename: string,
  now: number,
  message?: string,
  live?: boolean,
): AnalysisResult {
  return {
    id: makeId('disease', now),
    kind: 'disease',
    label: `Uncertain · ${candidate}`,
    score: cropPercent,
    uncertain: true,
    at: now,
    source: `AI model · ${filename}`,
    attention: false,
    ...(live !== undefined ? { live } : {}),
    explanation: message ?? `Low confidence prediction (${cropPercent}%). Try a clearer, well-lit photo of a single leaf.`,
  }
}

export function formatOrnamentalResult(
  match: Extract<LeafPreview, { kind: 'match' }>,
  filename: string,
  now: number,
  live: boolean,
): AnalysisResult {
  const plantConfidence = Number((match.plantConfidence * 100).toFixed(1))
  return {
    id: makeId('disease', now),
    kind: 'disease',
    label: `${match.plant} · ${match.label}`,
    score: null,
    plantConfidence,
    simulated: true,
    at: now,
    source: filename,
    attention: false,
    live,
    explanation: `${match.plant} · ${match.label} (${plantConfidence.toFixed(1)}% plant match). Health is simulated.`,
  }
}
