import type { InferenceSession } from 'onnxruntime-web'
import type { AnalysisResult } from '../types/farm'
import { makeId } from '../utils/format'
import { freshnessPixels } from './freshnessPixels'

const ORT_WASM_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/'
const DEFAULT_CONF_THRESHOLD = 0.70
export const FRESHNESS_LABELS: readonly string[] = ['Fresh', 'Wilting']

interface ModelConfig {
  temperature?: number
  input_size?: [number, number]
}

interface ParsedLabel {
  raw: string
  crop: string
  condition: string
  healthy: boolean
}

let ortPromise: Promise<typeof import('onnxruntime-web/wasm')> | null = null
let diseaseSessionPromise: Promise<InferenceSession> | null = null
let freshnessSessionPromise: Promise<InferenceSession> | null = null
let labelsPromise: Promise<ParsedLabel[]> | null = null
let configPromise: Promise<ModelConfig> | null = null
let inferenceQueue: Promise<unknown> = Promise.resolve()

function withInferenceLock<T>(task: () => Promise<T>): Promise<T> {
  const next = inferenceQueue.then(task, task)
  inferenceQueue = next.catch(() => {})
  return next
}

export function isBrowserAiSupported(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined' && typeof WebAssembly !== 'undefined'
}

function modelAssetUrl(relativePath: string): string {
  const base = typeof document !== 'undefined' ? document.baseURI : 'http://127.0.0.1/'
  const root = new URL(import.meta.env?.BASE_URL ?? '/', base)
  return new URL(relativePath.replace(/^\/+/, ''), root).href
}

async function getOrt() {
  if (!ortPromise) {
    ortPromise = import('onnxruntime-web/wasm')
      .then(ort => {
        ort.env.wasm.wasmPaths = ORT_WASM_CDN
        ort.env.wasm.numThreads = 1
        return ort
      })
      .catch(err => {
        ortPromise = null
        throw err
      })
  }
  return ortPromise
}

async function getDiseaseSession(): Promise<InferenceSession> {
  if (!diseaseSessionPromise) {
    diseaseSessionPromise = getOrt()
      .then(ort =>
        ort.InferenceSession.create(modelAssetUrl('models/disease.onnx'), {
          executionProviders: ['wasm'],
        }),
      )
      .catch(err => {
        diseaseSessionPromise = null
        throw err
      })
  }
  return diseaseSessionPromise
}

async function getFreshnessSession(): Promise<InferenceSession> {
  if (!freshnessSessionPromise) {
    freshnessSessionPromise = getOrt()
      .then(ort =>
        ort.InferenceSession.create(modelAssetUrl('models/freshness.onnx?v=4c8d2e25'), {
          executionProviders: ['wasm'],
        }),
      )
      .catch(err => {
        freshnessSessionPromise = null
        throw err
      })
  }
  return freshnessSessionPromise
}

function prettyLabel(raw: string): ParsedLabel {
  const sep = raw.indexOf('___')
  const cropRaw = sep >= 0 ? raw.slice(0, sep) : raw
  const condRaw = sep >= 0 ? raw.slice(sep + 3) : ''
  const clean = (s: string) => s.replace(/_/g, ' ').trim().replace(/\s+/g, ' ')
  const condition = clean(condRaw)
  return {
    raw,
    crop: clean(cropRaw).replace(/,+$/, ''),
    condition,
    healthy: condition.toLowerCase() === 'healthy',
  }
}

async function getClassLabels(): Promise<ParsedLabel[]> {
  if (!labelsPromise) {
    labelsPromise = fetch(modelAssetUrl('models/class_names.json'))
      .then(res => {
        if (!res.ok) throw new Error(`Failed to load class names (${res.status}).`)
        return res.json() as Promise<string[]>
      })
      .then(names => names.map(prettyLabel))
      .catch(err => {
        labelsPromise = null
        throw err
      })
  }
  return labelsPromise
}

async function getModelConfig(): Promise<ModelConfig> {
  if (!configPromise) {
    configPromise = fetch(modelAssetUrl('models/model_config.json'))
      .then(res => (res.ok ? (res.json() as Promise<ModelConfig>) : {}))
      .catch(() => ({}))
  }
  return configPromise
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError')
  }
}

async function imageToRgbFloatTensor(
  file: Blob,
  targetSize: number,
  mode: 'pad' | 'center_crop',
  signal?: AbortSignal,
): Promise<Float32Array> {
  checkAborted(signal)
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = mode === 'center_crop' ? bitmap.width : targetSize
    canvas.height = mode === 'center_crop' ? 128 : targetSize
    const ctx = canvas.getContext('2d', { willReadFrequently: mode === 'center_crop' })
    if (!ctx) throw new Error('Canvas 2D context is unavailable.')

    if (mode === 'center_crop') {
      ctx.globalCompositeOperation = 'copy'
      return freshnessPixels(bitmap.width, bitmap.height, targetSize, (top, count) => {
        ctx.drawImage(bitmap, 0, -top)
        return ctx.getImageData(0, 0, bitmap.width, count).data
      })
    }

    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'medium'

    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, targetSize, targetSize)
    const scale = Math.min(targetSize / bitmap.width, targetSize / bitmap.height)
    const drawW = bitmap.width * scale
    const drawH = bitmap.height * scale
    const dx = (targetSize - drawW) / 2
    const dy = (targetSize - drawH) / 2
    ctx.drawImage(bitmap, dx, dy, drawW, drawH)

    const { data } = ctx.getImageData(0, 0, targetSize, targetSize)
    const pixels = targetSize * targetSize
    const out = new Float32Array(pixels * 3)
    for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
      out[j] = data[i]
      out[j + 1] = data[i + 1]
      out[j + 2] = data[i + 2]
    }
    return out
  } finally {
    bitmap.close()
  }
}

function horizontalFlipRgb(src: Float32Array, size: number): Float32Array {
  const out = new Float32Array(src.length)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const srcIdx = (y * size + x) * 3
      const dstIdx = (y * size + (size - 1 - x)) * 3
      out[dstIdx] = src[srcIdx]
      out[dstIdx + 1] = src[srcIdx + 1]
      out[dstIdx + 2] = src[srcIdx + 2]
    }
  }
  return out
}

function applyTemperature(probs: Float32Array, temperature: number): Float32Array {
  if (!(temperature > 0) || temperature === 1) return probs
  const scaled = new Float32Array(probs.length)
  let sum = 0
  const invT = 1 / temperature
  for (let i = 0; i < probs.length; i++) {
    const val = Math.pow(Math.max(probs[i], 1e-12), invT)
    scaled[i] = val
    sum += val
  }
  if (sum > 0) {
    for (let i = 0; i < scaled.length; i++) scaled[i] /= sum
  }
  return scaled
}

export async function predictDiseaseInBrowser(
  file: Blob,
  filename: string,
  now: number,
  signal?: AbortSignal,
): Promise<AnalysisResult> {
  const [ort, session, labels, config] = await Promise.all([
    getOrt(),
    getDiseaseSession(),
    getClassLabels(),
    getModelConfig(),
  ])
  checkAborted(signal)

  const inputSize = config.input_size?.[0] ?? 224
  const t0 = performance.now()
  const rgb = await imageToRgbFloatTensor(file, inputSize, 'pad', signal)
  const flipped = horizontalFlipRgb(rgb, inputSize)

  const inputName = session.inputNames[0]
  const outputName = session.outputNames[0]

  const out1 = await withInferenceLock(() =>
    session.run({ [inputName]: new ort.Tensor('float32', rgb, [1, inputSize, inputSize, 3]) }),
  )
  checkAborted(signal)
  const out2 = await withInferenceLock(() =>
    session.run({ [inputName]: new ort.Tensor('float32', flipped, [1, inputSize, inputSize, 3]) }),
  )
  checkAborted(signal)

  const temperature = config.temperature && config.temperature > 0 ? config.temperature : 1.0
  const p1 = applyTemperature(out1[outputName].data as Float32Array, temperature)
  const p2 = applyTemperature(out2[outputName].data as Float32Array, temperature)

  const probs = new Float32Array(p1.length)
  for (let i = 0; i < p1.length; i++) {
    probs[i] = (p1[i] + p2[i]) / 2
  }

  let bestIdx = 0
  for (let i = 1; i < probs.length; i++) {
    if (probs[i] > probs[bestIdx]) bestIdx = i
  }

  const elapsedMs = Math.round(performance.now() - t0)
  const best = labels[bestIdx]
  const confidence = probs[bestIdx]
  const score = Math.round(confidence * 100)
  const accepted = confidence >= DEFAULT_CONF_THRESHOLD

  if (accepted && best) {
    return {
      id: makeId('disease', now),
      kind: 'disease',
      label: best.healthy ? `${best.crop} · Healthy` : `${best.crop} · ${best.condition}`,
      score,
      at: now,
      source: `AI model · ${filename}`,
      attention: !best.healthy,
      explanation: best.healthy
        ? `MobileNetV2 classified this ${best.crop} leaf as healthy with ${score}% confidence (${elapsedMs} ms).`
        : `MobileNetV2 detected ${best.condition} on ${best.crop} (${score}% confidence) (${elapsedMs} ms). Inspect affected leaves and review treatment options.`,
    }
  }

  const uncertainScore = Number((confidence * 100).toFixed(2))
  return {
    id: makeId('disease', now),
    kind: 'disease',
    label: best ? `Uncertain · ${best.crop} · ${best.healthy ? 'Healthy' : best.condition}` : 'Uncertain',
    score: uncertainScore,
    uncertain: true,
    at: now,
    source: `AI model · ${filename}`,
    attention: false,
    explanation:
      `Top confidence (${(confidence * 100).toFixed(1)}%) is below threshold (${Math.round(DEFAULT_CONF_THRESHOLD * 100)}%). ` +
      'Try a clearer, well-lit photo of a single leaf, or lower the threshold to inspect.',
  }
}

export async function predictFreshnessInBrowser(
  file: Blob,
  filename: string,
  now: number,
  signal?: AbortSignal,
): Promise<AnalysisResult> {
  const [ort, session] = await Promise.all([getOrt(), getFreshnessSession()])
  checkAborted(signal)

  const rgb = await imageToRgbFloatTensor(file, 160, 'center_crop', signal)
  const inputName = session.inputNames[0]
  const outputName = session.outputNames[0]
  const out = await withInferenceLock(() =>
    session.run({ [inputName]: new ort.Tensor('float32', rgb, [1, 160, 160, 3]) }),
  )
  checkAborted(signal)

  const scores = out[outputName].data as Float32Array
  if (scores.length !== FRESHNESS_LABELS.length || !scores.every(score => score >= 0 && score <= 1)) {
    throw new Error('The freshness model returned an unexpected result.')
  }

  const best = scores[1] > scores[0] ? 1 : 0
  const label = FRESHNESS_LABELS[best]
  const confidence = scores[best]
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
    explanation: `Browser (ONNX) confidence is ${score}%. ${attention ? 'Check the plant in person for signs of wilting.' : 'Continue routine visual checks.'}`,
  }
}
