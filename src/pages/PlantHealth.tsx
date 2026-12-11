import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Camera, CameraOff, ImagePlus, Leaf, RefreshCw, ScanLine } from 'lucide-react'
import { CameraPreview, CAMERA_IMAGE, HERO_IMAGE } from '../components/CameraPreview'
import { Button, EmptyState, LoadingSkeleton, PageHeading, Panel, StatusBadge } from '../components/kit'
import { TrendChart } from '../components/charts'
import { useFarm } from '../hooks/useFarm'
import { applyAnalysisResults, isAiAnalysis } from '../services/analysis'
import { cameraOnline } from '../services/camera'
import { changeSettings } from '../services/farm'
import { checkPlantHealthApi, predictDiseaseWithApi, predictFreshnessWithApi, type PlantHealthApiStatus } from '../services/plantHealthApi'
import type { AnalysisResult } from '../types/farm'
import { dateText, numberText } from '../utils/format'

function Result({ result }: { result?: AnalysisResult }) {
  if (!result) return <EmptyState title="Analysis pending" detail="Choose a plant photo to start an analysis." icon={Leaf} />
  return <div className="analysis-result">
    <div><StatusBadge tone={result.attention ? 'warning' : result.score === null ? 'unavailable' : 'normal'}>{result.label}</StatusBadge><small>{dateText(result.at)}</small></div>
    <p>{result.explanation}</p><p className="analysis-score">{result.score === null ? 'Score unavailable' : `${numberText(result.score)}% AI confidence`}</p>
    <small>{result.source}</small>
  </div>
}

function ResultHistory({ results }: { results: AnalysisResult[] }) {
  return <ul className="result-history">{results.slice(0, 8).map(result => {
    return <li key={result.id}><div><strong>{result.label}</strong><small>{dateText(result.at)}</small></div><StatusBadge tone={result.attention ? 'warning' : result.score === null ? 'unavailable' : 'normal'}>{result.score === null ? 'No score' : `${numberText(result.score)}% AI`}</StatusBadge></li>
  })}</ul>
}

function ImageAnalysis({ kind, results, apiHealth, onApiStatus }: {
  kind: AnalysisResult['kind']; results: AnalysisResult[]; apiHealth: PlantHealthApiStatus; onApiStatus: (next: PlantHealthApiStatus) => void
}) {
  const { change } = useFarm()
  const isFreshness = kind === 'freshness'
  const [upload, setUpload] = useState<{ file: File; url: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [validating, setValidating] = useState(false)
  const [drag, setDrag] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const uploadRevision = useRef(0)
  const urls = useRef(new Set<string>())
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const ownedUrls = urls.current
    return () => {
      pending.current?.abort()
      uploadRevision.current += 1
      for (const url of ownedUrls) URL.revokeObjectURL(url)
      ownedUrls.clear()
    }
  }, [])

  const pick = async (file?: File) => {
    if (!file || busy) return
    const revision = ++uploadRevision.current
    setValidating(false)
    setError('')
    if (upload) {
      URL.revokeObjectURL(upload.url)
      urls.current.delete(upload.url)
      setUpload(null)
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size === 0 || file.size > 8 * 1024 * 1024) {
      setError('Choose a non-empty JPEG, PNG or WebP image under 8 MB.')
      return
    }
    setValidating(true)
    const url = URL.createObjectURL(file)
    urls.current.add(url)
    const image = new Image()
    image.src = url
    try {
      await image.decode()
      if (revision !== uploadRevision.current) return
      setUpload({ file, url })
    } catch {
      if (revision === uploadRevision.current) setError('The selected file could not be opened as an image.')
    } finally {
      if (revision === uploadRevision.current) setValidating(false)
      if (revision !== uploadRevision.current || !image.naturalWidth) {
        URL.revokeObjectURL(url)
        urls.current.delete(url)
      }
    }
  }
  const startUploaded = async () => {
    if (!upload || busy || validating || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const predict = isFreshness ? predictFreshnessWithApi : predictDiseaseWithApi
      const result = await predict(upload.file, upload.file.name, Date.now(), controller.signal)
      if (controller.signal.aborted) return
      onApiStatus({ ...apiHealth, ok: true })
      change((farm, at) => applyAnalysisResults(farm, [result], at), `AI ${kind} analysis complete.`)
    } catch (error) {
      if (controller.signal.aborted) return
      setError(error instanceof Error ? error.message : `AI ${kind} analysis failed. Try again.`)
      const health = await checkPlantHealthApi(kind, controller.signal)
      if (!controller.signal.aborted) onApiStatus(health)
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <>
    <div className={`upload-zone ${drag ? 'is-dragging' : ''}`} onDragOver={event => { event.preventDefault(); if (!busy) setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={event => { event.preventDefault(); setDrag(false); void pick(event.dataTransfer.files[0]) }}>
      {upload ? <img src={upload.url} alt="Selected plant image preview" /> : <ImagePlus size={30} strokeWidth={1.5} aria-hidden="true" />}
      <div><strong>{upload ? upload.file.name : 'Drop a plant image here'}</strong><p>JPEG, PNG or WebP up to 8 MB</p></div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label={isFreshness ? 'Choose photo for freshness analysis' : 'Choose plant image'} onChange={event => { void pick(event.target.files?.[0]); event.target.value = '' }} />
      <Button onClick={() => input.current?.click()} disabled={busy}>{upload ? 'Choose another' : 'Choose image'}</Button>
    </div>
    {error && <p className="notice notice--error" role="alert">{error}</p>}
    <div className="button-row panel-footer">
      <Button icon={ScanLine} variant="primary" disabled={busy || validating || !upload} onClick={() => { void startUploaded() }}>{isFreshness ? 'Check freshness' : 'Analyze Image'}</Button>
    </div>
    {validating && <LoadingSkeleton label="Checking image…" />}
    {busy ? <LoadingSkeleton label={`Running AI ${kind} analysis…`} /> : <Result result={results[0]} />}
    {results.length > 1 && <><h3 className="subheading">Analysis history</h3><ResultHistory results={results.slice(1)} /></>}
  </>
}

export function PlantHealth() {
  const { state, provider, run, change } = useFarm()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [diseaseApi, setDiseaseApi] = useState<PlantHealthApiStatus>({ ok: false })
  const [freshnessApi, setFreshnessApi] = useState<PlantHealthApiStatus>({ ok: false })
  useEffect(() => {
    const controller = new AbortController()
    void checkPlantHealthApi('disease', controller.signal).then(status => { if (!controller.signal.aborted) setDiseaseApi(status) })
    void checkPlantHealthApi('freshness', controller.signal).then(status => { if (!controller.signal.aborted) setFreshnessApi(status) })
    return () => controller.abort()
  }, [])
  const online = cameraOnline(state)
  const snapshot = state.snapshots.find(item => item.id === selectedId) ?? state.snapshots[0]
  const aiResults = state.analyses.filter(isAiAnalysis)
  const freshness = aiResults.filter(result => result.kind === 'freshness')
  const disease = aiResults.filter(result => result.kind === 'disease')
  const saveInterval = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const interval = Number(new FormData(event.currentTarget).get('interval'))
    change((farm, at) => changeSettings(farm, { ...farm.settings, cameraInterval: interval }, at), 'Capture interval saved.')
  }
  return <>
    <PageHeading title="Plant health" description="View camera snapshots and check plant photos for wilting or signs of disease." />
    <Panel title="Camera monitoring" subtitle="ESP32-CAM · Sample images" action={<StatusBadge tone={online ? 'normal' : 'unavailable'}>{online ? 'Camera online' : 'Camera disconnected'}</StatusBadge>}>
      <div className="camera-layout">
        <CameraPreview snapshot={snapshot} online={online} />
        <div className="camera-controls">
          {!online && <p className="notice notice--warning"><CameraOff size={17} />The last saved image is available while the camera is disconnected.</p>}
          <div className="button-row"><Button icon={Camera} variant="primary" disabled={!online || !state.settings.demo} onClick={() => { setSelectedId(null); run((farm, at) => provider.camera.capture(farm, at)) }}>Capture Image</Button><Button icon={RefreshCw} disabled={!online || !state.settings.demo} onClick={() => { setSelectedId(null); run((farm, at) => provider.camera.refresh(farm, at)) }}>Refresh</Button></div>
          <form className="form-stack camera-interval" onSubmit={saveInterval}><label>Capture interval (minutes)<input type="number" name="interval" min="1" max="1440" defaultValue={state.settings.cameraInterval} required /></label><Button type="submit">Save interval</Button></form>
          <h3 className="subheading">Image gallery</h3>
          {state.snapshots.length === 0 ? <p className="muted">No snapshots available.</p> : <div className="gallery">{state.snapshots.map(item => <button key={item.id} type="button" aria-label={'View snapshot ' + dateText(item.at)} aria-pressed={snapshot?.id === item.id} onClick={() => setSelectedId(item.id)}><img src={item.image ? HERO_IMAGE : CAMERA_IMAGE} alt="" loading="lazy" /><small>{dateText(item.at, { hour: 'numeric', minute: '2-digit' })}</small></button>)}</div>}
        </div>
      </div>
    </Panel>
    <div className="grid-two section-block health-panels">
      <Panel
        title="Freshness monitoring"
        subtitle={freshnessApi.ok ? 'Fresh, Not so fresh, Wilting' : 'Start the FastAPI backend to check freshness'}
        action={<StatusBadge tone={freshnessApi.ok ? 'normal' : 'unavailable'}>{freshnessApi.ok ? 'AI model ready' : 'AI unavailable'}</StatusBadge>}
      >
        <ImageAnalysis kind="freshness" results={freshness} apiHealth={freshnessApi} onApiStatus={setFreshnessApi} />
        <h3 className="subheading">Freshness model confidence</h3>
        {freshness.some(result => result.score !== null)
          ? <TrendChart data={freshness.map(result => ({ at: result.at, value: result.score })).sort((a, b) => a.at - b.at)} label="Freshness model confidence" unit="%" height={175} />
          : <EmptyState title="No freshness readings yet" detail="Check freshness on a plant photo to start the graph." />}
      </Panel>
      <Panel
        title="Disease detection"
        subtitle={diseaseApi.ok ? `Connected · ${diseaseApi.modelName ?? 'MobileNetV2'} (${diseaseApi.classes ?? 38} classes)` : 'Start the FastAPI backend to analyze plant photos'}
        action={<StatusBadge tone={diseaseApi.ok ? 'normal' : 'unavailable'}>{diseaseApi.ok ? 'AI model ready' : 'AI unavailable'}</StatusBadge>}
      >
        <ImageAnalysis kind="disease" results={disease} apiHealth={diseaseApi} onApiStatus={setDiseaseApi} />
      </Panel>
    </div>
  </>
}
