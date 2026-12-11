import type { AnalysisResult } from '../types/farm'
import { makeId } from '../utils/format'

const API_URL = (import.meta.env.VITE_DISEASE_API_URL ?? 'http://127.0.0.1:8000').replace(/\/+$/, '')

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

export interface PlantHealthApiStatus {
  ok: boolean
  modelName?: string
  classes?: number
}

export async function checkPlantHealthApi(kind: AnalysisResult['kind'], signal: AbortSignal): Promise<PlantHealthApiStatus> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal.aborted) return { ok: false }
  signal.addEventListener('abort', abort, { once: true })
  const timer = window.setTimeout(abort, 2000)
  try {
    const path = kind === 'freshness' ? '/freshness/health' : '/health'
    const res = await fetch(`${API_URL}${path}`, { signal: controller.signal })
    if (!res.ok) return { ok: false }
    const data = (await res.json()) as { status?: string; model_name?: string | null; classes?: number }
    return { ok: data.status === 'ok', modelName: data.model_name ?? undefined, classes: data.classes }
  } catch {
    return { ok: false }
  } finally {
    signal.removeEventListener('abort', abort)
    window.clearTimeout(timer)
  }
}

async function uploadImage<T>(path: string, file: Blob, filename: string, signal: AbortSignal): Promise<T> {
  const form = new FormData()
  form.append('file', file, filename)

  const res = await fetch(`${API_URL}${path}`, { method: 'POST', body: form, signal }).catch(() => {
    throw new Error('Could not reach the AI backend. Start FastAPI and try again.')
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { detail?: unknown } | null
    throw new Error(typeof body?.detail === 'string' ? body.detail : `AI API error (${res.status}).`)
  }
  return res.json() as Promise<T>
}

export async function predictDiseaseWithApi(file: Blob, filename: string, now: number, signal: AbortSignal): Promise<AnalysisResult> {
  const data = await uploadImage<ApiPredictResponse>('/predict', file, filename, signal)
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
  const candidateScore = candidate ? Math.round(candidate.confidence * 100) : null
  return {
    id: makeId('disease', now),
    kind: 'disease',
    label: candidate ? `Uncertain (${candidate.crop} · ${candidate.condition})` : 'Uncertain',
    score: candidateScore,
    at: now,
    source: `AI model · ${filename}`,
    attention: true,
    explanation: data.message ?? 'Low confidence prediction. Try a clearer, well-lit photo of a single leaf.',
  }
}

export async function predictFreshnessWithApi(file: Blob, filename: string, now: number, signal: AbortSignal): Promise<AnalysisResult> {
  const { label, confidence } = await uploadImage<{ label: string; confidence: number }>('/freshness/predict', file, filename, signal)
  if (!['Fresh', 'Not so fresh', 'Wilting'].includes(label) || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error('The freshness model returned an unexpected result.')
  }

  const attention = label !== 'Fresh'
  return {
    id: makeId('freshness', now),
    kind: 'freshness',
    label,
    score: Math.round(confidence * 1000) / 10,
    at: now,
    source: `AI model · ${filename}`,
    attention,
    explanation: attention ? 'Check the plant in person for signs of wilting.' : 'Continue routine visual checks.',
  }
}
