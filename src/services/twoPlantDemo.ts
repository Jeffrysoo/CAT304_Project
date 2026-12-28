import { ORNAMENTAL_REFERENCE_FEATURES } from './ornamentalReferences'
import { twoPlantWeights as model } from './twoPlantWeights'

export type DemoLeaf = typeof model.labels[number]
export type LeafPreview =
  | { kind: 'retake', reason: string }
  | { kind: 'match', plant: DemoLeaf, label: 'Healthy (simulated)', live: false, score: null, plantConfidence: number, trainingImage: boolean }

// The fallback is intentionally stricter than the standalone two-photo-group viewer.
export const ORNAMENTAL_MARGIN = 2.0
// Maximum Euclidean distance in the 12-feature leaf space to an ornamental training reference.
export const ORNAMENTAL_MAX_DISTANCE = 0.25

function checkDimensions(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || Math.min(width, height) < 100 ||
      width * height > 24_000_000 || Math.max(width, height) > 12000) {
    throw new Error('Choose an image at least 100 pixels per side and no larger than 24 megapixels.')
  }
}

type Sample = { light: number, sat: number, hue: number }

// Match predict_leaf.py. Only compare pairs where both pixels belong to the leaf mask.
export function extractLeafFeatures(rgba: Uint8ClampedArray, width: number, height: number): number[] {
  checkDimensions(width, height)
  if (rgba.length !== width * height * 4) throw new Error('The image could not be read.')
  const n = model.grid
  const pixels: (Sample | undefined)[] = new Array(n * n)
  let total = 0, saturation = 0, squared = 0, pale = 0, yellow = 0
  const at = (i: number, size: number) => Math.floor((0.08 + (i + 0.5) * (0.84 / n)) * size)
  for (let y = 0; y < n; y++) {
    const row = at(y, height) * width
    for (let x = 0; x < n; x++) {
      const pos = 4 * (row + at(x, width))
      const r = rgba[pos], g = rgba[pos + 1], b = rgba[pos + 2]
      if (g < 38 || g < r - 6 || g < b + 10 || g - (r + b) / 2 < 8) continue
      const light = (r + 2 * g + b) / 1020
      const sat = (g - Math.min(r, b)) / (g + 1)
      const hue = (r - b) / (r + g + b + 1)
      pixels[y * n + x] = { light, sat, hue }
      total++
      saturation += sat
      squared += sat * sat
      if (sat < 0.39 && light > 0.5) pale++
      if (hue > 0.145) yellow++
    }
  }
  if (total / (n * n) < model.min_green) {
    throw new Error('Too little green leaf area. Fill the frame with one leaf and try again.')
  }
  const mean = saturation / total
  const features = [mean, Math.sqrt(Math.max(0, squared / total - mean * mean)), pale / total, yellow / total]
  for (const gap of [1, 5]) {
    let count = 0, light = 0, sat = 0, hue = 0, strong = 0
    const compare = (a: Sample | undefined, b: Sample | undefined) => {
      if (!a || !b) return
      count++
      light += Math.abs(a.light - b.light)
      sat += Math.abs(a.sat - b.sat)
      hue += Math.abs(a.hue - b.hue)
      if (Math.abs(a.sat - b.sat) > 0.15) strong++
    }
    for (let i = 0; i < pixels.length; i++) {
      if (i % n >= gap) compare(pixels[i], pixels[i - gap])
      if (i >= gap * n) compare(pixels[i], pixels[i - gap * n])
    }
    if (!count) throw new Error('Move closer to a single leaf and try again.')
    features.push(light / count, sat / count, hue / count, strong / count)
  }
  return features
}

export function leafMargin(rgba: Uint8ClampedArray, width: number, height: number): number {
  const features = extractLeafFeatures(rgba, width, height)
  return features.reduce((sum, feature, i) => sum + feature * model.weights[i], Number(model.bias))
}

export function verifyOrnamentalSimilarity(
  features: ReadonlyArray<number>,
  trainingImage: boolean,
  references: ReadonlyArray<ReadonlyArray<number>> = ORNAMENTAL_REFERENCE_FEATURES,
  maxDistance = ORNAMENTAL_MAX_DISTANCE,
): boolean {
  if (trainingImage) return true
  if (references.length === 0) return false
  let minDistance = Infinity
  for (const ref of references) {
    if (ref.length !== features.length) continue
    let sumSq = 0
    for (let i = 0; i < features.length; i++) {
      const diff = features[i] - ref[i]
      sumSq += diff * diff
    }
    const distance = Math.sqrt(sumSq)
    if (distance < minDistance) minDistance = distance
  }
  return Number.isFinite(minDistance) && minDistance <= maxDistance
}

export function demoPreview(margin: number, trainingImage: boolean, verifiedSimilarity = trainingImage): LeafPreview {
  if (!Number.isFinite(margin) || Math.abs(margin) < ORNAMENTAL_MARGIN) {
    return { kind: 'retake', reason: 'The two groups look too similar. Try a different angle in even light.' }
  }
  if (!verifiedSimilarity) {
    return { kind: 'retake', reason: 'Could not verify similarity against the original ornamental training samples.' }
  }
  // Only the appearance group is learned. Health is a presentation scenario.
  // Logistic regression's winning-class probability, conditional on these two plants.
  // Keep it separate from disease confidence. The health label is never scored.
  const plantConfidence = 1 / (1 + Math.exp(-Math.abs(margin)))
  return { kind: 'match', plantConfidence, plant: model.labels[margin >= 0 ? 1 : 0],
    label: 'Healthy (simulated)', score: null, live: false, trainingImage }
}

async function isTrainingImage(file: File) {
  if (!globalThis.crypto?.subtle) return false
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return model.training_sha256.some(value => hash === value)
}

// Local pixels only. No network call, crop inference, persistence or live fallback.
export async function compareLeaf(file: File, signal: AbortSignal): Promise<LeafPreview> {
  signal.throwIfAborted()
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || !file.size || file.size > 8 * 1024 * 1024) {
    throw new Error('Choose a JPEG, PNG or WebP photo up to 8 MB.')
  }
  const image = new Image()
  const url = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  try {
    image.src = url
    await image.decode()
    signal.throwIfAborted()
    const w = image.naturalWidth, h = image.naturalHeight
    checkDimensions(w, h)
    canvas.width = w
    canvas.height = h
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('This browser could not open the image.')
    context.drawImage(image, 0, 0)
    const features = extractLeafFeatures(context.getImageData(0, 0, w, h).data, w, h)
    const margin = features.reduce((sum, feature, i) => sum + feature * model.weights[i], Number(model.bias))
    const trainingImage = await isTrainingImage(file)
    const verified = verifyOrnamentalSimilarity(features, trainingImage)
    signal.throwIfAborted()
    return demoPreview(margin, trainingImage, verified)
  } finally {
    canvas.width = canvas.height = 1
    URL.revokeObjectURL(url)
  }
}
