import type { AnalysisResult, FarmState, Snapshot } from '../types/farm'
import { makeId } from '../utils/format'
import { FRESHNESS_LABELS, isBrowserAiSupported, predictDiseaseInBrowser, predictFreshnessInBrowser } from './browserAi'

export const HAS_BACKEND_API = Boolean(
  import.meta.env?.PROD ? (import.meta.env?.VITE_DISEASE_API_URL as string | undefined)?.trim() : true,
)

export const DISEASE_API_URL = import.meta.env?.DEV
  ? '/api'
  : (import.meta.env?.VITE_DISEASE_API_URL as string | undefined) ?? 'http://127.0.0.1:8000'

// A production site can use Keras without exposing the farm control API.
const freshnessApi = import.meta.env?.PROD && import.meta.env.VITE_FRESHNESS_API_URL?.trim()
  || (HAS_BACKEND_API ? DISEASE_API_URL : '')

export async function predictFreshnessWithApi(
  file: Blob,
  filename: string,
  now: number,
  signal?: AbortSignal,
): Promise<AnalysisResult> {
  if (!freshnessApi) {
    if (!isBrowserAiSupported()) throw new Error('Freshness prediction is unavailable on this device.')
    return predictFreshnessInBrowser(file, filename, now, signal)
  }
  const form = new FormData()
  form.append('file', file, filename)
  let response: Response
  try {
    response = await fetch(`${freshnessApi.replace(/\/+$/, '')}/freshness/predict`, { method: 'POST', body: form, signal })
  } catch (err) {
    if (!signal?.aborted && isBrowserAiSupported()) {
      return predictFreshnessInBrowser(file, filename, now, signal)
    }
    throw err
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: unknown } | null
    throw new Error(typeof body?.detail === 'string' ? body.detail : `Freshness API error (${response.status}).`)
  }
  const { label, confidence } = await response.json() as { label: string; confidence: number }
  if (!FRESHNESS_LABELS.includes(label) || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error('The freshness model returned an unexpected result.')
  }
  const attention = label !== 'Fresh'
  const score = Math.round(confidence * 1000) / 10
  return {
    id: makeId('freshness', now),
    kind: 'freshness',
    label,
    score,
    at: now,
    source: `AI model · ${filename}`,
    attention,
    explanation: `Backend (Keras) confidence is ${score}%. ${attention ? 'Check the plant in person for signs of wilting.' : 'Continue routine visual checks.'}`,
  }
}

interface ApiPrediction {
  raw: string
  crop: string
  condition: string
  healthy: boolean
  confidence: number
}

interface ApiPredictResponse {
  filename?: string
  status: 'ok' | 'uncertain'
  prediction: ApiPrediction | null
  top_candidate?: ApiPrediction
  inference_ms?: number
  message?: string | null
}

export interface DiseaseApiHealth {
  ok: boolean
  modelName?: string
  classes?: number
}

export async function checkDiseaseApiHealth(signal?: AbortSignal): Promise<DiseaseApiHealth> {
  if (!HAS_BACKEND_API) {
    return isBrowserAiSupported()
      ? { ok: true, modelName: 'MobileNetV2 (Browser ONNX)', classes: 38 }
      : { ok: false }
  }
  try {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 2000)
    if (signal) signal.addEventListener('abort', () => controller.abort(), { once: true })
    try {
      const res = await fetch(`${DISEASE_API_URL}/health`, { signal: controller.signal })
      if (!res.ok) {
        return isBrowserAiSupported()
          ? { ok: true, modelName: 'MobileNetV2 (Browser ONNX)', classes: 38 }
          : { ok: false }
      }
      const data = (await res.json()) as { status?: string; model_name?: string; classes?: number }
      return { ok: data.status === 'ok', modelName: data.model_name, classes: data.classes }
    } finally {
      window.clearTimeout(timer)
    }
  } catch {
    return isBrowserAiSupported()
      ? { ok: true, modelName: 'MobileNetV2 (Browser ONNX)', classes: 38 }
      : { ok: false }
  }
}

export async function predictDiseaseWithApi(
  file: Blob,
  filename: string,
  now: number,
  signal?: AbortSignal,
): Promise<AnalysisResult> {
  if (!HAS_BACKEND_API && isBrowserAiSupported()) {
    return predictDiseaseInBrowser(file, filename, now, signal)
  }
  try {
    const data = await requestDisease(file, filename, signal)
    return formatDiseaseResult(data, filename, now)
  } catch (err) {
    if (!signal?.aborted && isBrowserAiSupported()) {
      return predictDiseaseInBrowser(file, filename, now, signal)
    }
    throw err
  }
}

// Demo routing uses the API confidence before the UI rounds it to whole percentages.
export async function requestDisease(file: Blob, filename: string, signal?: AbortSignal): Promise<ApiPredictResponse> {
  const form = new FormData()
  form.append('file', file, filename)

  const res = await fetch(`${DISEASE_API_URL}/predict`, { method: 'POST', body: form, signal })
  if (!res.ok) {
    const detail = await res.json().catch(() => ({} as { detail?: string }))
    throw new Error(detail.detail ?? `AI API error (${res.status})`)
  }

  return (await res.json()) as ApiPredictResponse
}

export function formatDiseaseResult(data: ApiPredictResponse, filename: string, now: number): AnalysisResult {
  const latencyText = typeof data.inference_ms === 'number' ? ` (${data.inference_ms} ms)` : ''

  if (data.status === 'ok' && data.prediction) {
    const { crop, condition, healthy, confidence } = data.prediction
    const score = Math.round(confidence * 100)
    return {
      id: makeId('disease', now),
      kind: 'disease',
      label: healthy ? `${crop} · Healthy` : `${crop} · ${condition}`,
      score,
      at: now,
      source: `AI model · ${filename}`,
      attention: !healthy,
      explanation: healthy
        ? `MobileNetV2 classified this ${crop} leaf as healthy with ${score}% confidence${latencyText}.`
        : `MobileNetV2 detected ${condition} on ${crop} (${score}% confidence)${latencyText}. Inspect affected leaves and review treatment options.`,
    }
  }

  const candidate = data.top_candidate
  const candidateScore = candidate ? Number((candidate.confidence * 100).toFixed(2)) : null
  const candidateLabel = candidate
    ? `${candidate.crop} · ${candidate.healthy ? 'Healthy' : candidate.condition}`
    : null
  return {
    id: makeId('disease', now),
    kind: 'disease',
    label: candidateLabel ? `Uncertain · ${candidateLabel}` : 'Uncertain',
    score: candidateScore,
    uncertain: true,
    at: now,
    source: `AI model · ${filename}`,
    attention: false,
    explanation: data.message ?? 'Low confidence prediction. Try a clearer, well-lit photo of a single leaf.',
  }
}

export function getSnapshotImageAsset(snapshot: Pick<Snapshot, 'image' | 'imageUrl' | 'filename'>): { filename: string; url: string } {
  if (snapshot.imageUrl) {
    return { filename: snapshot.filename ?? 'esp32-capture.jpg', url: snapshot.imageUrl }
  }
  const filename = snapshot.image === 1 ? 'botanical-hero.webp' : 'demo-camera.webp'
  const base = typeof document !== 'undefined' ? document.baseURI : 'http://127.0.0.1/'
  const mediaRoot = new URL((import.meta.env?.BASE_URL ?? '/') + 'media/', base)
  return { filename, url: new URL(filename, mediaRoot).href }
}

export async function predictImageWithApi(
  file: Blob,
  filename: string,
  now: number,
  signal?: AbortSignal,
): Promise<AnalysisResult[]> {
  const settled = await Promise.allSettled([
    predictFreshnessWithApi(file, filename, now, signal),
    predictDiseaseWithApi(file, filename, now, signal),
  ])
  const results = settled
    .filter((item): item is PromiseFulfilledResult<AnalysisResult> => item.status === 'fulfilled')
    .map(item => item.value)
  if (results.length === 0) {
    const firstRejected = settled.find((item): item is PromiseRejectedResult => item.status === 'rejected')
    throw firstRejected?.reason ?? new Error('AI analysis failed.')
  }
  return results
}

export async function predictSnapshotWithApi(
  snapshot: Pick<Snapshot, 'image' | 'imageUrl' | 'filename'>,
  now: number,
  signal?: AbortSignal,
): Promise<AnalysisResult[]> {
  const { filename, url } = getSnapshotImageAsset(snapshot)
  const imageRes = await fetch(url, { signal })
  if (!imageRes.ok) {
    throw new Error(`Failed to load snapshot image (${imageRes.status})`)
  }
  const blob = await imageRes.blob()
  return predictImageWithApi(blob, filename, now, signal)
}

export function detectNewCapture(prevTopId: string | undefined, next: FarmState): Snapshot | null {
  const top = next.snapshots[0]
  if (!top || top.id === prevTopId || top.id.startsWith('seed-')) return null
  return top
}
