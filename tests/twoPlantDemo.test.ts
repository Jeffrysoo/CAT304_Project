import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareLeaf, demoPreview, leafMargin, verifyOrnamentalSimilarity } from '../src/services/twoPlantDemo'
import { applyAnalysisResults } from '../src/services/analysis'
import { createFarm, changeSettings, selectVisibleFarmState } from '../src/services/farm'
import { formatOrnamentalResult, routeUpload } from '../src/services/demoUpload'

test('ornamental comparison uses absolute margin 2, never a health confidence', () => {
  for (const [value, plant] of [[-2, 'Pothos'], [2, 'Philodendron']] as const) {
    assert.deepEqual(demoPreview(value, true), {
      kind: 'match', plant, label: 'Healthy (simulated)', score: null, live: false, plantConfidence: 1 / (1 + Math.exp(-2)), trainingImage: true,
    })
  }
  for (const value of [-1.999, 0, 1.999, NaN, Infinity]) assert.equal(demoPreview(value, false).kind, 'retake')
})

test('poor images and cancelled comparisons cannot show a healthy result', async () => {
  assert.throws(() => leafMargin(new Uint8ClampedArray(144 * 144 * 4),144,144), /green/)
  assert.throws(() => leafMargin(new Uint8ClampedArray(1),144,144), /read/)
  assert.throws(() => leafMargin(new Uint8ClampedArray(1),50,50), /100 pixels/)
  assert.throws(() => leafMargin(new Uint8ClampedArray(1),6000,6000), /24 megapixels/)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(compareLeaf(new File(['a'], 'leaf.png', { type: 'image/png' }), controller.signal), { name: 'AbortError' })
})

async function check(confidence: unknown, margin: number | 'broken', status = 'ok', failFreshness = false, verified = true) {
  const saved = globalThis.fetch
  const calls: string[] = []
  const candidate = { raw: 'Tomato___healthy', condition: 'healthy', crop: 'Tomato', healthy: true, confidence }
  const abort = new AbortController()
  globalThis.fetch = async url => {
    if (String(url).endsWith('/freshness/predict')) {
      calls.push('freshness')
      return Response.json({ label: 'Fresh', confidence: 0.99 }, { status: failFreshness ? 503 : 200 })
    }
    assert.ok(String(url).endsWith('/predict'))
    calls.push('disease')
    if (status === 'down') return Response.json({}, { status: 503 })
    return Response.json({ status, prediction: status === 'ok' ? candidate : null, top_candidate: candidate })
  }
  try {
    const result = await routeUpload(new File(['a'], 'leaf.png'), 'leaf.png', 123, abort.signal, async () => {
      calls.push('compare')
      if (margin === 'broken') throw new Error('decode error')
      return demoPreview(margin, false, verified)
    })
    return { result, calls }
  } finally {
    globalThis.fetch = saved
  }
}

test('at 50% or higher keep the crop, preserve it even if freshness fails', async () => {
  for (const confidence of [0.5, 0.7999, 0.9999]) {
    const { result, calls } = await check(confidence, -4, 'ok', confidence > 0.8)
    assert.deepEqual(calls.sort(), ['disease', 'freshness'])
    assert.equal(result.kind, 'crop')
    assert.equal(result.results.at(-1)?.label, 'Tomato · Healthy')
    assert.equal(result.results.length, confidence > 0.8 ? 1 : 2)
  }
})

test('use confidence before rounding below 50% and read the original top candidate on uncertainty', async () => {
  for (const [confidence,status] of [[0.4999,'ok'],[0.45,'uncertain']] as const) {
    const {result,calls} = await check(confidence, -2.1, status)
    assert.deepEqual(calls, ['freshness','disease','compare'])
    assert.equal(result.kind, 'match')
    assert.equal(result.cropPercent, confidence===0.4999 ? 49.99 : 45)
    assert.equal(result.plant, 'Pothos')
    assert.equal(result.live, false)
    assert.equal(result.score, null)
    assert.equal(result.freshness?.kind, 'freshness')
    assert.equal(result.freshness?.label, 'Fresh')
    assert.equal(result.freshness?.score, 99)
  }
})

test('weak, unverified, or failed ornamental inference reuses original V8.3 once, with freshness', async () => {
  for (const [value, verified] of [[0.4, true], ['broken', true], [10, false]] as const) {
    const {result,calls} = await check(0.45,value,'uncertain',false,verified)
    assert.deepEqual(calls,['freshness','disease','compare'])
    assert.equal(result.kind, 'uncertain')
    assert.equal(result.candidate, 'Tomato · Healthy')
    assert.equal(result.cropPercent, 45)
    assert.equal(result.disease.label, 'Uncertain · Tomato · Healthy')
    assert.equal(result.disease.score, 45)
    assert.equal(result.disease.uncertain, true)
    assert.equal(result.disease.attention, false)
    assert.equal(result.freshness?.label, 'Fresh')
    assert.equal(result.freshness?.score, 99)
  }
})

test('independent similarity check rejects unverified or out-of-distribution features', () => {
  const ref = [0.2, 0.05, 0.1, 0.02, 0.01, 0.01, 0.01, 0.0, 0.03, 0.03, 0.02, 0.01]
  const close = [0.22, 0.06, 0.11, 0.02, 0.01, 0.01, 0.01, 0.0, 0.03, 0.03, 0.02, 0.01]
  const far = [0.9, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
  assert.equal(verifyOrnamentalSimilarity(far, true, []), true)
  assert.equal(verifyOrnamentalSimilarity(close, false, []), false)
  assert.equal(verifyOrnamentalSimilarity(close, false, [ref]), true)
  assert.equal(verifyOrnamentalSimilarity(far, false, [ref]), false)
  assert.equal(demoPreview(10, false).kind, 'retake')
})

test('missing, invalid or failed disease inference preserves freshness when available and rejects when both fail', async () => {
  for (const value of [undefined,null,-0.1,1.2,'0.33']) {
    const { result } = await check(value, 4, 'ok', false)
    assert.equal(result.kind, 'crop')
    assert.equal(result.results.length, 1)
    assert.equal(result.results[0].kind, 'freshness')
    assert.ok(result.diseaseError)
    await assert.rejects(check(value, 4, 'ok', true))
  }
  const partial = await check(0.1, 3, 'down', false)
  assert.equal(partial.result.kind, 'crop')
  assert.equal(partial.result.results.length, 1)
  assert.equal(partial.result.results[0].kind, 'freshness')
  assert.ok(partial.result.diseaseError)
  await assert.rejects(check(0.1, 3, 'down', true))
})

test('a stricter server threshold keeps freshness and returns uncertain without triggering ornamental fallback', async () => {
  for (const confidence of [0.55, 0.65, 0.85]) {
    const {result,calls} = await check(confidence, 3, 'uncertain')
    assert.equal(result.kind, 'uncertain')
    assert.deepEqual(calls, ['freshness', 'disease'])
    assert.equal(result.freshness?.label, 'Fresh')
    assert.equal(result.disease.uncertain, true)
    assert.equal(result.disease.score, Number((confidence * 100).toFixed(2)))
  }
})

test('plant confidence follows the winning-class probability on either side of the boundary', () => {
  for (const margin of [Math.log(19), -Math.log(19)]) {
    const match = demoPreview(margin, false, true)
    assert.equal(match.kind, 'match')
    assert.ok(Math.abs(match.plantConfidence - 0.95) < 1e-12)
    assert.equal(match.score, null)
    assert.equal(match.live, false)
  }
})

test('ornamental matches persist in Previous Results and History in both modes without alerts or V8.3 scores', () => {
  const at = Date.parse('2026-12-28T09:00:00Z')
  const match = {
    kind: 'match' as const,
    plant: 'Pothos' as const,
    label: 'Healthy (simulated)' as const,
    live: false as const,
    score: null,
    plantConfidence: 0.929,
    cropPercent: 41.25,
    trainingImage: false,
    freshness: null,
  }
  const base = createFarm(at)
  const demoRes = formatOrnamentalResult(match, 'pothos.jpg', at + 1000, false)
  assert.equal(demoRes.label, 'Pothos · Healthy (simulated)')
  assert.equal(demoRes.score, null)
  assert.equal(demoRes.plantConfidence, 92.9)
  assert.equal(demoRes.simulated, true)
  assert.equal(demoRes.imageUrl, undefined)
  assert.equal(demoRes.attention, false)
  assert.ok(!demoRes.explanation.includes('41.25'))
  assert.ok(!demoRes.explanation.includes('V8.3'))

  const afterDemo = applyAnalysisResults(base, [demoRes], at + 1000, 'Demo analysis', false)
  assert.equal(afterDemo.analyses[0].id, demoRes.id)
  assert.equal(afterDemo.records[0].type, 'disease')
  assert.equal(afterDemo.records[0].value, '92.9% plant match')
  assert.equal(afterDemo.records[0].status, 'Pothos · Healthy (simulated)')
  assert.equal(afterDemo.records[0].source, 'Demo analysis')
  assert.equal(afterDemo.records[0].simulated, true)
  assert.equal(afterDemo.alerts.length, base.alerts.length)

  const liveBase = changeSettings(base, { ...base.settings, demo: false }, at + 2000)
  const liveRes = formatOrnamentalResult(match, 'pothos.jpg', at + 3000, true)
  const afterLive = applyAnalysisResults(liveBase, [liveRes], at + 3000, 'Demo analysis', true)
  const visibleLive = selectVisibleFarmState(afterLive)
  assert.equal(visibleLive.analyses.length, 1)
  assert.equal(visibleLive.analyses[0].label, 'Pothos · Healthy (simulated)')
  assert.equal(visibleLive.analyses[0].plantConfidence, 92.9)
  assert.equal(visibleLive.analyses[0].imageUrl, undefined)
  assert.equal(visibleLive.records.filter(r => r.type === 'disease').length, 1)
  assert.equal(visibleLive.records.find(r => r.type === 'disease')?.source, 'Demo analysis')
  assert.equal(visibleLive.alerts.length, selectVisibleFarmState(liveBase).alerts.length)
})

test('uncertain disease and ornamental results save alongside independent freshness without disease alerts', () => {
  const at = Date.parse('2026-12-28T10:00:00Z')
  const base = createFarm(at)
  const freshness = {
    id: 'freshness-real-1',
    kind: 'freshness' as const,
    label: 'Fresh',
    score: 94.2,
    at,
    source: 'AI model · leaf.jpg',
    attention: false,
    explanation: 'Model confidence is 94.2%. Continue routine visual checks.',
  }
  const uncertainDisease = {
    id: 'disease-uncertain-1',
    kind: 'disease' as const,
    label: 'Uncertain · Soybean · Healthy',
    score: 61.35,
    uncertain: true,
    at,
    source: 'AI model · leaf.jpg',
    attention: false,
    explanation: 'Top confidence (61.4%) is below threshold (70%).',
  }

  const afterUncertain = applyAnalysisResults(base, [freshness, uncertainDisease], at, 'AI model', false)
  assert.equal(afterUncertain.analyses[0].id, 'disease-uncertain-1')
  assert.equal(afterUncertain.analyses[0].uncertain, true)
  assert.equal(afterUncertain.analyses[0].score, 61.35)
  assert.equal(afterUncertain.analyses[1].id, 'freshness-real-1')
  assert.equal(afterUncertain.analyses[1].score, 94.2)
  assert.equal(afterUncertain.records[0].type, 'disease')
  assert.equal(afterUncertain.records[0].uncertain, true)
  assert.equal(afterUncertain.records[0].value, 61.35)
  assert.equal(afterUncertain.records[1].type, 'freshness')
  assert.equal(afterUncertain.records[1].value, 94.2)
  assert.equal(afterUncertain.alerts.filter(a => a.category === 'Disease').length, base.alerts.filter(a => a.category === 'Disease').length)

  const match = {
    kind: 'match' as const,
    plant: 'Philodendron' as const,
    label: 'Healthy (simulated)' as const,
    live: false as const,
    score: null,
    plantConfidence: 88.4 / 100,
    cropPercent: 32.1,
    trainingImage: false,
    freshness,
  }
  const ornamental = formatOrnamentalResult(match, 'philo.jpg', at + 1000, false)
  const afterOrnamental = applyAnalysisResults(base, [freshness, ornamental], at + 1000, 'AI model', false)
  assert.equal(afterOrnamental.analyses[0].label, 'Philodendron · Healthy (simulated)')
  assert.equal(afterOrnamental.analyses[0].plantConfidence, 88.4)
  assert.equal(afterOrnamental.analyses[0].score, null)
  assert.equal(afterOrnamental.analyses[1].label, 'Fresh')
  assert.equal(afterOrnamental.analyses[1].score, 94.2)
  assert.equal(afterOrnamental.records[0].source, 'Demo analysis')
  assert.equal(afterOrnamental.records[0].value, '88.4% plant match')
  assert.equal(afterOrnamental.records[1].source, 'AI model')
  assert.equal(afterOrnamental.records[1].value, 94.2)
  assert.equal(afterOrnamental.alerts.filter(a => a.category === 'Disease').length, base.alerts.filter(a => a.category === 'Disease').length)
})
