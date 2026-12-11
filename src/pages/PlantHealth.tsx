import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Camera, CameraOff, ImagePlus, Leaf, RefreshCw, ScanLine } from 'lucide-react'
import { CameraPreview, CAMERA_IMAGE, HERO_IMAGE } from '../components/CameraPreview'
import { TrendChart } from '../components/charts'
import { Button, EmptyState, LoadingSkeleton, PageHeading, Panel, StatusBadge } from '../components/kit'
import { useFarm } from '../hooks/useFarm'
import { analyze, applyAnalysisResults } from '../services/analysis'
import { cameraOnline } from '../services/camera'
import { checkDiseaseApiHealth, predictDiseaseWithApi, type DiseaseApiHealth } from '../services/diseaseApi'
import { changeSettings, demoImageInput } from '../services/farm'
import type { AnalysisInput, AnalysisResult } from '../types/farm'
import { dateText, numberText } from '../utils/format'

function Result({ result }: { result?: AnalysisResult }) {
  if (!result) return <EmptyState title="Analysis pending" detail="Analyze a photo or use the latest saved camera snapshot." icon={Leaf} />
  const isAi = result.source.startsWith('AI model')
  return <div className="analysis-result">
    <div><StatusBadge tone={result.attention ? 'warning' : result.score === null ? 'unavailable' : 'normal'}>{result.label}</StatusBadge><small>{dateText(result.at)}</small></div>
    <p>{result.explanation}</p><p className="analysis-score">{result.score === null ? 'Score unavailable' : `${numberText(result.score)}% ${isAi ? 'AI' : 'demo'} ${result.kind === 'freshness' ? 'freshness score' : 'confidence'}`}</p>
    <small>{isAi ? result.source : `Simulated result · ${result.source}`}</small>
  </div>
}

function ResultHistory({ results }: { results: AnalysisResult[] }) {
  if (results.length === 0) return <p className="muted">No previous results.</p>
  return <ul className="result-history">{results.slice(0, 8).map(result => {
    const isAi = result.source.startsWith('AI model')
    return <li key={result.id}><div><strong>{result.label}</strong><small>{dateText(result.at)}</small></div><StatusBadge tone={result.attention ? 'warning' : result.score === null ? 'unavailable' : 'normal'}>{result.score === null ? 'No score' : `${result.score}% ${isAi ? 'AI' : 'demo'}`}</StatusBadge></li>
  })}</ul>
}

function ImageAnalysis({ apiHealth, onApiStatus }: { apiHealth: DiseaseApiHealth; onApiStatus: (next: DiseaseApiHealth) => void }) {
  const { state, change, provider } = useFarm()
  const [upload, setUpload] = useState<{ file: File; url: string; input: AnalysisInput } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [validating, setValidating] = useState(false)
  const [drag, setDrag] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const uploadRevision = useRef(0)
  const urls = useRef(new Set<string>())
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const ownedUrls = urls.current
    return () => {
      window.clearTimeout(timer.current)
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
      setUpload({ file, url, input: { source: file.name, width: image.naturalWidth, height: image.naturalHeight, bytes: file.size } })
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
    if (!upload || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await predictDiseaseWithApi(upload.file, upload.input.source, Date.now())
      onApiStatus({ ...apiHealth, ok: true })
      change((farm, at) => applyAnalysisResults(farm, [result], at, 'AI model'), 'AI disease analysis complete.')
    } catch {
      onApiStatus({ ok: false })
      change((farm, at) => analyze(farm, upload.input, at, undefined, provider.analysis), 'AI API offline — used demo analysis fallback.')
    } finally {
      setBusy(false)
    }
  }

  const startSnapshot = (source: AnalysisInput) => {
    setBusy(true)
    timer.current = window.setTimeout(() => {
      change((farm, at) => analyze(farm, source, at, undefined, provider.analysis), 'Demo analysis complete.')
      setBusy(false)
    }, 650)
  }
  const disease = state.analyses.filter(result => result.kind === 'disease')
  return <>
    <div className={`upload-zone ${drag ? 'is-dragging' : ''}`} onDragOver={event => { event.preventDefault(); if (!busy) setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={event => { event.preventDefault(); setDrag(false); void pick(event.dataTransfer.files[0]) }}>
      {upload ? <img src={upload.url} alt="Selected plant image preview" /> : <ImagePlus size={30} strokeWidth={1.5} aria-hidden="true" />}
      <div><strong>{upload ? upload.input.source : 'Drop a plant image here'}</strong><p>JPEG, PNG or WebP up to 8 MB</p></div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Choose plant image" onChange={event => { void pick(event.target.files?.[0]); event.target.value = '' }} />
      <Button onClick={() => input.current?.click()} disabled={busy}>{upload ? 'Choose another' : 'Choose image'}</Button>
    </div>
    {error && <p className="notice notice--error" role="alert">{error}</p>}
    {upload && (upload.input.width < 224 || upload.input.height < 224) && <p className="notice notice--warning">Image quality warning. A clear image at least 224 × 224 pixels is needed for the demo to return a score.</p>}
    <div className="button-row panel-footer">
      <Button icon={ScanLine} variant="primary" disabled={busy || validating || !upload} onClick={() => { void startUploaded() }}>Analyze Image</Button>
      <Button disabled={busy || !state.settings.demo || !state.snapshots.length} onClick={() => startSnapshot(demoImageInput)}>Analyze latest snapshot</Button>
    </div>
    {validating && <LoadingSkeleton label="Checking image…" />}
    {busy ? <LoadingSkeleton label={apiHealth.ok ? 'Running AI disease analysis…' : 'Running analysis…'} /> : <Result result={disease[0]} />}
    <h3 className="subheading">Analysis history</h3><ResultHistory results={disease.slice(1)} />
  </>
}

export function PlantHealth() {
  const { state, provider, run, change } = useFarm()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [apiHealth, setApiHealth] = useState<DiseaseApiHealth>({ ok: false })
  useEffect(() => {
    const controller = new AbortController()
    void checkDiseaseApiHealth(controller.signal).then(setApiHealth)
    return () => controller.abort()
  }, [])
  const online = cameraOnline(state)
  const snapshot = state.snapshots.find(item => item.id === selectedId) ?? state.snapshots[0]
  const freshness = state.analyses.filter(result => result.kind === 'freshness')
  const saveInterval = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const interval = Number(new FormData(event.currentTarget).get('interval'))
    change((farm, at) => changeSettings(farm, { ...farm.settings, cameraInterval: interval }, at), 'Capture interval saved.')
  }
  return <>
    <PageHeading title="Plant health" description="See your plants up close, track freshness and try demo image analysis." />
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
      <Panel title="Freshness monitoring" subtitle="Provisional demo classifications and scores">
        <Result result={freshness[0]} />
        <TrendChart data={[...freshness].reverse().map(result => ({ at: result.at, value: result.score }))} label="Freshness score" range="week" unit="%" height={175} />
        <h3 className="subheading">Previous results</h3><ResultHistory results={freshness.slice(1)} />
      </Panel>
      <Panel
        title="Disease detection"
        subtitle={apiHealth.ok ? `Connected · ${apiHealth.modelName ?? 'MobileNetV2'} (${apiHealth.classes ?? 38} classes)` : 'Demo fallback · Start local FastAPI server for AI predictions'}
        action={<StatusBadge tone={apiHealth.ok ? 'normal' : 'unavailable'}>{apiHealth.ok ? 'AI API online' : 'Demo fallback'}</StatusBadge>}
      >
        <ImageAnalysis apiHealth={apiHealth} onApiStatus={setApiHealth} />
      </Panel>
    </div>
  </>
}
