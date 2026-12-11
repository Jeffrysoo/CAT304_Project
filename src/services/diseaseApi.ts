import type { AnalysisResult } from '../types/farm'
import { makeId } from '../utils/format'

export const DISEASE_API_URL = (import.meta.env.VITE_DISEASE_API_URL as string | undefined) ?? 'http://127.0.0.1:8000'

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
  try {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 2000)
    if (signal) signal.addEventListener('abort', () => controller.abort(), { once: true })
    try {
      const res = await fetch(`${DISEASE_API_URL}/health`, { signal: controller.signal })
      if (!res.ok) return { ok: false }
      const data = (await res.json()) as { status?: string; model_name?: string; classes?: number }
      return { ok: data.status === 'ok', modelName: data.model_name, classes: data.classes }
    } finally {
      window.clearTimeout(timer)
    }
  } catch {
    return { ok: false }
  }
}

export async function predictDiseaseWithApi(file: Blob, filename: string, now: number): Promise<AnalysisResult> {
  const form = new FormData()
  form.append('file', file, filename)

  const res = await fetch(`${DISEASE_API_URL}/predict`, { method: 'POST', body: form })
  if (!res.ok) {
    const detail = await res.json().catch(() => ({} as { detail?: string }))
    throw new Error(detail.detail ?? `AI API error (${res.status})`)
  }

  const data = (await res.json()) as ApiPredictResponse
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
