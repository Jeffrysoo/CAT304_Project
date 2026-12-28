// Match ImageOps.fit(..., BILINEAR) in backend/app.py. Pillow widens the
// triangle filter when shrinking, then rounds to 8 bits after each pass.
const precision = 2 ** 22

function samplingWeights(length: number, side: number, size: number) {
  const scale = side / size
  const radius = Math.max(1, scale)
  return Array.from({ length: size }, (_, i) => {
    const center = (length - side) / 2 + (i + 0.5) * scale
    const first = Math.max(0, Math.floor(center - radius + 0.5))
    const end = Math.min(length, Math.floor(center + radius + 0.5))
    const weights = Array.from({ length: end - first }, (_, j) =>
      Math.max(0, 1 - Math.abs(first + j + 0.5 - center) / radius),
    )
    const sum = weights.reduce((a, b) => a + b, 0)
    return { first, weights: weights.map(w => Math.round(w / sum * precision)) }
  })
}

export function freshnessPixels(
  width: number,
  height: number,
  size: number,
  readRows: (top: number, count: number) => Uint8ClampedArray,
): Float32Array {
  const side = Math.min(width, height)
  const columns = samplingWeights(width, side, size)
  const rows = samplingWeights(height, side, size)
  const stride = size * 3
  const output = new Float32Array(size * stride)
  // Keep only the horizontally reduced RGB rows in memory for large camera photos.
  const reduced = new Uint8ClampedArray(height * stride)
  const last = rows[size - 1]
  const end = last.first + last.weights.length
  for (let top = rows[0].first; top < end; top += 128) {
    const count = Math.min(128, end - top)
    const data = readRows(top, count)
    for (let y = 0; y < count; y++) {
      for (let x = 0; x < size; x++) {
        const { first, weights } = columns[x]
        const offset = (y * width + first) * 4
        for (let c = 0; c < 3; c++) {
          let sum = 0
          for (let k = 0; k < weights.length; k++) {
            sum += data[offset + k * 4 + c] * weights[k]
          }
          reduced[(top + y) * stride + x * 3 + c] = Math.round(sum / precision)
        }
      }
    }
  }

  for (let y = 0; y < size; y++) {
    const { first, weights } = rows[y]
    for (let i = 0; i < stride; i++) {
      let sum = 0
      for (let k = 0; k < weights.length; k++) {
        sum += reduced[(first + k) * stride + i] * weights[k]
      }
      output[y * stride + i] = Math.round(sum / precision)
    }
  }
  return output
}
