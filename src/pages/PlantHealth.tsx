import { formatOrnamentalResult, routeUpload, type UploadPreview } from '../services/demoUpload'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Camera, CameraOff, Database, ImagePlus, Leaf, ScanLine, Trash2, Video } from 'lucide-react'
import { CameraPreview, CAMERA_IMAGE, HERO_IMAGE } from '../components/CameraPreview'
import { TrendChart } from '../components/charts'
import { Button, ConfirmationDialog, EmptyState, LoadingSkeleton, PageHeading, Pagination, Panel, RangeSelect, StatusBadge } from '../components/kit'
import type { TimeRange } from '../data/farm'
import { useFarm } from '../hooks/useFarm'
import { analyze, applyAnalysisResults } from '../services/analysis'
import { cameraOnline, cameraStreamUrl } from '../services/camera'
import { checkDiseaseApiHealth, HAS_BACKEND_API, predictSnapshotWithApi } from '../services/diseaseApi'
import { changeSettings, demoImageInput } from '../services/farm'
import { isCloudSnapshot, isSupabaseConfigured } from '../services/supabase'
import type { AnalysisInput, AnalysisResult, Snapshot } from '../types/farm'
import { dateText, numberText, rangeStart } from '../utils/format'

function scoreLabel(result: AnalysisResult) {
  if (result.kind === 'disease') return 'confidence'
  return result.source.startsWith('AI model') ? 'confidence score' : 'demo score'
}

function Result({ result, preview, analyzing = false, analyzingLabel }: { result?: AnalysisResult; preview?: UploadPreview | null; analyzing?: boolean; analyzingLabel?: string }) {
  const content = preview ? (
    <div className="analysis-result" role="status" aria-live="polite">
      {preview.kind === 'match' ? <>
        <div><StatusBadge tone="normal">{preview.plant} · {preview.label}</StatusBadge></div>
        <p className="analysis-score">{(preview.plantConfidence * 100).toFixed(1)}% plant match</p>
      </> : <>
        <div><StatusBadge tone="warning">Uncertain · {preview.candidate}</StatusBadge></div>
        <p className="analysis-score">Plant match unavailable</p>
      </>}
    </div>
  ) : !result ? (
    <EmptyState title="Analysis pending" detail="Analyze a photo or use the latest saved camera snapshot." icon={Leaf} />
  ) : result.simulated ? (
    <div className="analysis-result" role="status" aria-live="polite">
      <div><StatusBadge tone="normal">{result.label}</StatusBadge><small>{dateText(result.at)}</small></div>
      <p className="analysis-score">{result.plantConfidence !== undefined ? `${result.plantConfidence.toFixed(1)}% plant match` : 'Score unavailable'}</p>
    </div>
  ) : (
    <div className="analysis-result">
      <div><StatusBadge tone={result.attention || result.uncertain ? 'warning' : result.score === null ? 'unavailable' : 'normal'}>{result.label}</StatusBadge><small>{dateText(result.at)}</small></div>
      <p>{result.explanation}</p>
      <p className="analysis-score">{result.score === null ? 'Score unavailable' : `${numberText(result.score)}% ${scoreLabel(result)}`}</p>
      <small>{result.source}</small>
    </div>
  )
  return (
    <div className="analysis-slot">
      <div className={analyzing ? 'analysis-slot-hidden' : undefined} aria-hidden={analyzing || undefined}>{content}</div>
      {analyzing && (
        <div className="analysis-result analysis-result--loading" role="status" aria-live="polite">
          <div><StatusBadge tone="info">Analyzing</StatusBadge><small>In progress</small></div>
          <p>{analyzingLabel ?? 'Running analysis…'}</p>
          <p className="analysis-score">Evaluating leaf features…</p>
          <small>Updating status shortly</small>
        </div>
      )}
    </div>
  )
}

function ResultHistory({ results }: { results: AnalysisResult[] }) {
  const [page, setPage] = useState(0)
  if (results.length === 0) return <p className="muted">No previous results.</p>
  const lastPage = Math.max(0, Math.ceil(results.length / 5) - 1)
  const visiblePage = Math.min(page, lastPage)
  return <>
    <ul className="result-history">{results.slice(visiblePage * 5, visiblePage * 5 + 5).map(result => (
      <li key={result.id}><div><strong>{result.label}</strong><small>{dateText(result.at)}</small></div><StatusBadge tone={result.attention || result.uncertain ? 'warning' : result.simulated || result.score !== null ? 'normal' : 'unavailable'}>{result.simulated && result.plantConfidence !== undefined ? `${result.plantConfidence.toFixed(1)}% match` : result.score === null ? 'No score' : `${result.score}%`}</StatusBadge></li>
    ))}</ul>
    <Pagination page={visiblePage} totalPages={lastPage + 1} onChange={setPage} />
  </>
}

type UploadItem = { file: File; url: string; input: AnalysisInput }

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

function extractPastedImage(clipboardData: DataTransfer | null): File | null {
  if (!clipboardData) return null
  const itemFile = Array.from(clipboardData.items ?? [])
    .find(item => item.kind === 'file' && item.type.startsWith('image/'))
    ?.getAsFile()
  const raw = itemFile ?? Array.from(clipboardData.files ?? []).find(file => file.type.startsWith('image/'))
  if (!raw) return null
  if (raw.name) return raw
  const ext = raw.type.split('/')[1] || 'png'
  return new File([raw], `pasted-image.${ext}`, { type: raw.type })
}

function ImageUpload({ busy, setBusy, preview, setPreview, onPreviewResults, onImageSelected, onAnalysisComplete }: {
  busy: boolean
  setBusy: (next: boolean) => void
  preview: UploadPreview | null
  setPreview: (next: UploadPreview | null) => void
  onPreviewResults: (results: AnalysisResult[] | null) => void
  onImageSelected: () => void
  onAnalysisComplete: (slots: { freshness: boolean; disease: boolean }) => void
}) {
  const { state, change, notify, apiHealth, setApiHealth } = useFarm()
  const [upload, setUpload] = useState<UploadItem | null>(null)
  const [pendingPaste, setPendingPaste] = useState<UploadItem | null>(null)
  const [error, setError] = useState('')
  const [validating, setValidating] = useState(false)
  const [drag, setDrag] = useState(false)
  const activeUpload = useRef<AbortController | null>(null)
  const analysisRevision = useRef(0)
  const uploadRevision = useRef(0)
  const urls = useRef(new Set<string>())
  const input = useRef<HTMLInputElement>(null)
  const revokeUrl = useCallback((url?: string) => {
    if (!url) return
    URL.revokeObjectURL(url)
    urls.current.delete(url)
  }, [])

  const cancelActiveAnalysis = useCallback(() => {
    analysisRevision.current += 1
    if (activeUpload.current) {
      activeUpload.current.abort('replaced')
      activeUpload.current = null
    }
    setBusy(false)
  }, [setBusy])

  useEffect(() => {
    const ownedUrls = urls.current
    return () => {
      analysisRevision.current += 1
      activeUpload.current?.abort()
      uploadRevision.current += 1
      for (const url of ownedUrls) URL.revokeObjectURL(url)
      ownedUrls.clear()
    }
  }, [])

  const validateImage = useCallback(async (file: File): Promise<UploadItem | null> => {
    const revision = ++uploadRevision.current
    setValidating(false)
    setError('')
    if (!ALLOWED_IMAGE_TYPES.includes(file.type) || file.size === 0 || file.size > 8 * 1024 * 1024) {
      setError('Choose a non-empty JPEG, PNG or WebP image under 8 MB.')
      return null
    }
    setValidating(true)
    const url = URL.createObjectURL(file)
    urls.current.add(url)
    const image = new Image()
    image.src = url
    try {
      await image.decode()
      if (revision !== uploadRevision.current || !image.naturalWidth) {
        revokeUrl(url)
        if (revision === uploadRevision.current && !image.naturalWidth) {
          setError('The selected file could not be opened as an image.')
        }
        return null
      }
      return { file, url, input: { source: file.name, width: image.naturalWidth, height: image.naturalHeight, bytes: file.size } }
    } catch {
      revokeUrl(url)
      if (revision === uploadRevision.current) setError('The selected file could not be opened as an image.')
      return null
    } finally {
      if (revision === uploadRevision.current) setValidating(false)
    }
  }, [revokeUrl])

  const pick = async (file?: File) => {
    if (!file) return
    cancelActiveAnalysis()
    setPreview(null)
    onPreviewResults(null)
    onImageSelected()
    if (upload) {
      revokeUrl(upload.url)
      setUpload(null)
    }
    const next = await validateImage(file)
    if (next) setUpload(next)
  }

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (busy || pendingPaste) return
      const target = event.target
      if (target instanceof HTMLElement && (
        target.isContentEditable ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLInputElement && target.type !== 'file')
      )) return
      const file = extractPastedImage(event.clipboardData)
      if (!file) return
      event.preventDefault()
      void validateImage(file).then(next => {
        if (next) setPendingPaste(next)
      })
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [busy, pendingPaste, validateImage])

  const cancelPaste = () => {
    if (!pendingPaste) return
    revokeUrl(pendingPaste.url)
    setPendingPaste(null)
  }

  const confirmPaste = () => {
    if (!pendingPaste) return
    cancelActiveAnalysis()
    if (upload) revokeUrl(upload.url)
    setPreview(null)
    onPreviewResults(null)
    onImageSelected()
    setUpload(pendingPaste)
    setPendingPaste(null)
    setError('')
  }
  const startUploaded = async (asLive = false) => {
    if (!upload || busy || validating || pendingPaste || activeUpload.current || (asLive && preview)) return
    const revision = ++analysisRevision.current
    const job = new AbortController()
    activeUpload.current = job
    setPreview(null)
    onPreviewResults(null)
    setBusy(true)
    setError('')
    const timer = window.setTimeout(() => job.abort('timeout'), 45000)
    try {
      const outcome = await routeUpload(upload.file, upload.input.source, Date.now(), job.signal)
      if (job.signal.aborted || revision !== analysisRevision.current) return
      setApiHealth({ ...apiHealth, ok: true })
      const nowAt = Date.now()
      const isLive = !state.settings.demo
      if (outcome.kind === 'uncertain') {
        const batch: AnalysisResult[] = [
          ...(outcome.freshness ? [{ ...outcome.freshness, at: nowAt, live: isLive }] : []),
          { ...outcome.disease, at: nowAt, live: isLive },
        ]
        change((farm, at) => farm.settings.demo === state.settings.demo
          ? applyAnalysisResults(farm, batch.map(item => ({ ...item, at })), at, 'AI model', !farm.settings.demo) : farm,
        outcome.freshnessError
          ? `Uncertain disease result saved. Freshness unavailable: ${outcome.freshnessError}`
          : 'Analysis complete (uncertain disease result saved).')
        if (outcome.freshnessError) setError(`Freshness analysis unavailable: ${outcome.freshnessError}`)
        onAnalysisComplete({ freshness: !outcome.freshness, disease: false })
        return
      }
      if (outcome.kind === 'match') {
        const ornamental = formatOrnamentalResult(outcome, upload.input.source, nowAt, isLive)
        const batch: AnalysisResult[] = [
          ...(outcome.freshness ? [{ ...outcome.freshness, at: nowAt, live: isLive }] : []),
          ornamental,
        ]
        change((farm, at) => farm.settings.demo === state.settings.demo
          ? applyAnalysisResults(farm, batch.map(item => ({ ...item, at })), at, 'AI model', !farm.settings.demo) : farm,
        outcome.freshnessError
          ? `${outcome.plant} · ${outcome.label} saved. Freshness unavailable: ${outcome.freshnessError}`
          : `${outcome.plant} · ${outcome.label} saved to Previous Results and History.`)
        if (outcome.freshnessError) setError(`Freshness analysis unavailable: ${outcome.freshnessError}`)
        onAnalysisComplete({ freshness: !outcome.freshness, disease: false })
        return
      }
      const hasFreshness = outcome.results.some(item => item.kind === 'freshness')
      const hasDisease = outcome.results.some(item => item.kind === 'disease')
      if (!asLive && !state.settings.demo) {
        onPreviewResults(outcome.results.map(item => ({ ...item, source: `${item.source} · Preview only (not saved as live data)` })))
        notify(outcome.diseaseError
          ? 'Freshness preview complete. Disease analysis unavailable.'
          : outcome.freshnessError
            ? 'Disease preview complete. Freshness analysis unavailable.'
            : 'AI preview complete (not saved as live data).')
      } else {
        const message = outcome.diseaseError
          ? 'Freshness result saved. Disease analysis unavailable.'
          : outcome.freshnessError
            ? 'Disease result saved. Freshness analysis unavailable.'
            : asLive ? 'AI analysis saved as live data.' : 'AI test analysis complete (demo data).'
        change((farm, at) => farm.settings.demo === state.settings.demo
          ? applyAnalysisResults(farm, outcome.results, at, 'AI model', asLive) : farm, message)
      }
      if (outcome.diseaseError) setError(`Disease analysis unavailable: ${outcome.diseaseError}`)
      else if (outcome.freshnessError) setError(`Freshness analysis unavailable: ${outcome.freshnessError}`)
      onAnalysisComplete({ freshness: !hasFreshness, disease: !hasDisease })
    } catch {
      if (revision === analysisRevision.current && (!job.signal.aborted || job.signal.reason === 'timeout')) {
        setApiHealth({ ok: false })
        setError('Analysis unavailable. Check the local model server and try again.')
      }
    } finally {
      window.clearTimeout(timer)
      if (activeUpload.current === job) {
        activeUpload.current = null
        setBusy(false)
      }
    }
  }
  return <>
    <div className={`upload-zone ${drag ? 'is-dragging' : ''}`} onDragOver={event => { event.preventDefault(); if (!busy) setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={event => { event.preventDefault(); setDrag(false); void pick(event.dataTransfer.files[0]) }}>
      {upload ? <img src={upload.url} alt="Selected plant image preview" /> : <ImagePlus size={30} strokeWidth={1.5} aria-hidden="true" />}
      <div><strong>{upload ? upload.input.source : 'Drop or paste a plant image here'}</strong><p>JPEG, PNG or WebP up to 8 MB · Ctrl+V supported</p></div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Choose plant image" onChange={event => { void pick(event.target.files?.[0]); event.target.value = '' }} />
      <Button onClick={() => input.current?.click()}>{upload ? 'Choose Another' : 'Choose Image'}</Button>
    </div>
    {error && <p className="notice notice--error" role="alert">{error}</p>}
    {upload && (upload.input.width < 224 || upload.input.height < 224) && <p className="notice notice--warning">Image quality warning. A clear image at least 224 × 224 pixels is needed to return a score.</p>}
    <div className="button-row panel-footer">
      <Button icon={ScanLine} variant="primary" disabled={busy || validating || !upload} onClick={() => { void startUploaded(false) }}>Analyze Image</Button>
      <Button icon={Database} disabled={busy || validating || !upload || !!preview} onClick={() => { void startUploaded(true) }}>Analyze as Live Data</Button>
    </div>
    {validating && <LoadingSkeleton label="Checking image…" />}
    {busy && <LoadingSkeleton label="Running analysis…" />}
    {pendingPaste && (
      <ConfirmationDialog
        title="Use pasted image?"
        description={`${pendingPaste.input.source} (${pendingPaste.input.width} × ${pendingPaste.input.height} px). Confirm to load this image into Image Upload.`}
        confirmLabel="Use Image"
        onCancel={cancelPaste}
        onConfirm={confirmPaste}
      >
        <img src={pendingPaste.url} alt="Pasted plant image preview" className="dialog-preview" />
      </ConfirmationDialog>
    )}
  </>
}

export function PlantHealth() {
  const { state, now, provider, change, apiHealth, setApiHealth, analyzingCapture, captureAndAnalyze, deleteSnapshot } = useFarm()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Snapshot | null>(null)
  const [deletingSnapshot, setDeletingSnapshot] = useState(false)
  const [stream, setStream] = useState<'off' | 'playing' | 'failed'>('off')
  const [busy, setBusy] = useState(false)
  const [analyzingSelected, setAnalyzingSelected] = useState(false)
  const [uploadPreview, setUploadPreview] = useState<UploadPreview | null>(null)
  const [pendingSlots, setPendingSlots] = useState<{ freshness: boolean; disease: boolean }>({ freshness: false, disease: false })
  const [analysisFilter, setAnalysisFilter] = useState<'all' | 'live' | 'demo'>('all')
  const [freshnessRange, setFreshnessRange] = useState<TimeRange>('all')
  const [diseaseRange, setDiseaseRange] = useState<TimeRange>('all')
  const [previewResults, setPreviewResults] = useState<{ freshness?: AnalysisResult; disease?: AnalysisResult } | null>(null)
  const resetMonitoringForSelection = useCallback(() => {
    setPreviewResults(null)
    setUploadPreview(null)
    setPendingSlots({ freshness: true, disease: true })
  }, [])
  const handleUploadPreview = (next: UploadPreview | null) => {
    setUploadPreview(next)
    if (next) setAnalysisFilter('all')
  }
  const activeUploadPreview = !state.settings.demo || analysisFilter === 'all' ? uploadPreview : null
  const handlePreviewResults = (results: AnalysisResult[] | null) => {
    if (!results) {
      setPreviewResults(null)
      return
    }
    setPreviewResults({
      freshness: results.find(item => item.kind === 'freshness'),
      disease: results.find(item => item.kind === 'disease'),
    })
  }
  useEffect(() => {
    setPreviewResults(null)
    setUploadPreview(null)
    setPendingSlots({ freshness: false, disease: false })
  }, [state.settings.demo])
  useEffect(() => {
    const controller = new AbortController()
    void checkDiseaseApiHealth(controller.signal).then(health => {
      if (!controller.signal.aborted) setApiHealth(health)
    })
    return () => controller.abort()
  }, [setApiHealth])
  const online = cameraOnline(state)
  const snapshot = state.snapshots.find(item => item.id === selectedId) ?? state.snapshots[0]
  const visibleAnalyses = !state.settings.demo || analysisFilter === 'all'
    ? state.analyses
    : state.analyses.filter(result => (analysisFilter === 'live' ? result.live === true : !result.live))
  const activeFreshnessPreview = !state.settings.demo ? previewResults?.freshness : undefined
  const activeDiseasePreview = !state.settings.demo ? previewResults?.disease : undefined
  const freshness = visibleAnalyses.filter(result => result.kind === 'freshness')
  const disease = visibleAnalyses.filter(result => result.kind === 'disease')
  const currentFreshness = pendingSlots.freshness ? undefined : (activeFreshnessPreview ?? freshness[0])
  const currentDisease = pendingSlots.disease ? undefined : (activeDiseasePreview ?? disease[0])
  const freshnessMetric = currentFreshness ? scoreLabel(currentFreshness) : 'confidence score'
  // Simulated scores and model confidence measure different things.
  const freshnessPoints = freshness
    .filter(result => scoreLabel(result) === freshnessMetric && result.at >= rangeStart(freshnessRange, now) && result.at <= now)
    .reverse()
    .map(result => ({ at: result.at, value: result.score }))
  const diseasePoints = [...disease]
    .filter(result => !result.simulated && !result.uncertain && result.at >= rangeStart(diseaseRange, now) && result.at <= now)
    .reverse()
    .map(result => ({ at: result.at, value: result.score }))
  const saveInterval = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const interval = Number(new FormData(event.currentTarget).get('interval'))
    change((farm, at) => changeSettings(farm, { ...farm.settings, cameraInterval: interval }, at), 'Capture interval saved.')
  }
  const analyzeSelectedSnapshot = async () => {
    if (!snapshot || busy || analyzingSelected || analyzingCapture) return
    setPreviewResults(null)
    setUploadPreview(null)
    setAnalyzingSelected(true)
    try {
      const results = await predictSnapshotWithApi(snapshot, Date.now())
      setApiHealth({ ...apiHealth, ok: true })
      change((farm, at) => applyAnalysisResults(farm, results, at, 'AI model', Boolean(snapshot.live)), 'AI plant health analysis complete.')
      setPendingSlots({ freshness: false, disease: false })
    } catch {
      setApiHealth({ ok: false })
      change((farm, at) => analyze(farm, demoImageInput, at, undefined, provider.analysis), 'AI API offline — used local fallback analysis.')
      setPendingSlots({ freshness: false, disease: false })
    } finally {
      setAnalyzingSelected(false)
    }
  }
  return <>
    <PageHeading title="Plant Health" description="Inspect your plants up close, track freshness, and monitor leaf health." />
    <Panel title="Camera Monitoring" subtitle="ESP32-CAM · Live feed and gallery" action={<StatusBadge tone={online ? 'normal' : 'unavailable'}>{online ? 'Online' : 'Offline'}</StatusBadge>}>
      <div className="camera-layout">
        {stream === 'playing' ? (
          <figure className="camera-preview camera-preview--stream">
            <img src={cameraStreamUrl} alt="Live view from the ESP32-CAM" onError={() => setStream('failed')} />
          </figure>
        ) : <CameraPreview snapshot={snapshot} online={online} />}
        <div className="camera-controls">
          {stream === 'failed' && <p className="notice notice--warning" role="alert"><CameraOff size={17} />The live stream is unavailable. Check the camera connection and try again.</p>}
          {!online && stream === 'off' && snapshot && <p className="notice notice--warning"><CameraOff size={17} />The last saved image is available while the camera is disconnected.</p>}
          <div className="button-row">
            <Button icon={Camera} variant="primary" disabled={!online || analyzingCapture || busy} onClick={() => { setStream('off'); setSelectedId(null); setPreviewResults(null); setUploadPreview(null); setPendingSlots({ freshness: false, disease: false }); void captureAndAnalyze() }}>Capture &amp; Analyze</Button>
            {HAS_BACKEND_API && <Button icon={Video} onClick={() => setStream(stream === 'playing' ? 'off' : 'playing')}>{stream === 'playing' ? 'Stop Live Stream' : 'Start Live Stream'}</Button>}
          </div>
          <form className="form-stack camera-interval" onSubmit={saveInterval}><label>Capture interval (minutes)<input type="number" name="interval" min="1" max="1440" defaultValue={state.settings.cameraInterval} required /></label><Button type="submit">Save Interval</Button></form>
          <h3 className="subheading">Image Gallery</h3>
          {state.snapshots.length === 0 ? <p className="muted">No snapshots available.</p> : <div className="gallery">{state.snapshots.map(item => <button key={item.id} type="button" aria-label={'View snapshot ' + dateText(item.at)} aria-pressed={stream !== 'playing' && snapshot?.id === item.id} onClick={() => { setStream('off'); setSelectedId(item.id); resetMonitoringForSelection() }}><img src={item.imageUrl ?? (item.image ? HERO_IMAGE : CAMERA_IMAGE)} alt="" loading="lazy" /><small>{dateText(item.at, { hour: 'numeric', minute: '2-digit' })}</small></button>)}</div>}
          <div className="button-row panel-footer">
            <Button icon={ScanLine} variant="primary" disabled={busy || analyzingSelected || analyzingCapture || !snapshot} onClick={() => { void analyzeSelectedSnapshot() }}>Analyze Selected Image</Button>
            {snapshot && stream !== 'playing' && <Button icon={Trash2} disabled={deletingSnapshot || analyzingSelected || analyzingCapture} onClick={() => setPendingDelete(snapshot)}>{deletingSnapshot ? 'Deleting Image…' : 'Delete Image'}</Button>}
          </div>
        </div>
      </div>
    </Panel>
    {pendingDelete && <ConfirmationDialog
      title="Delete captured image?"
      description={`Permanently delete the image captured on ${dateText(pendingDelete.at)} from ${isCloudSnapshot(pendingDelete) || (pendingDelete.live && isSupabaseConfigured()) ? 'the shared gallery on all devices' : 'this browser’s gallery'}?`}
      confirmLabel="Delete Image"
      danger
      onCancel={() => setPendingDelete(null)}
      onConfirm={() => {
        const id = pendingDelete.id
        setPendingDelete(null)
        setDeletingSnapshot(true)
        void deleteSnapshot(id).then(deleted => {
          if (deleted) setSelectedId(selected => selected === id ? null : selected)
        }).finally(() => setDeletingSnapshot(false))
      }}
    />}
    <Panel title="Image Upload" subtitle="Upload or paste a plant photo to check leaf freshness and disease" className="section-block">
      <ImageUpload key={state.settings.demo ? 'demo' : 'live'} busy={busy} setBusy={setBusy} preview={uploadPreview} setPreview={handleUploadPreview} onPreviewResults={handlePreviewResults} onImageSelected={resetMonitoringForSelection} onAnalysisComplete={setPendingSlots} />
    </Panel>
    {state.settings.demo && (
      <div className="filter-tabs section-block" role="group" aria-label="Filter monitoring results">
        {([['all', 'All Results'], ['live', 'Live Data'], ['demo', 'Demo Data']] as const).map(([value, label]) => (
          <Button key={value} variant={analysisFilter === value ? 'primary' : 'secondary'} aria-pressed={analysisFilter === value} onClick={() => setAnalysisFilter(value)}>{label}</Button>
        ))}
      </div>
    )}
    <div className="grid-two section-block health-panels">
      <Panel title="Freshness Monitoring" subtitle="Leaf freshness classifications and scores" action={<RangeSelect value={freshnessRange} onChange={setFreshnessRange} />}>
        <Result result={currentFreshness} analyzing={busy || analyzingSelected || analyzingCapture} analyzingLabel={apiHealth.ok ? 'Running AI freshness analysis…' : 'Running analysis…'} />
        <TrendChart data={freshnessPoints} label={freshnessMetric === 'confidence score' ? 'Confidence score' : 'Demo score'} range={freshnessRange} unit="%" height={175} />
        <h3 className="subheading">Previous Results</h3><ResultHistory key={`freshness-${analysisFilter}`} results={pendingSlots.freshness || activeFreshnessPreview ? freshness : freshness.slice(1)} />
      </Panel>
      <Panel
        title="Disease Monitoring"
        subtitle={activeUploadPreview ? undefined : apiHealth.ok ? `Connected · ${apiHealth.modelName ?? 'MobileNetV2'} (${apiHealth.classes ?? 38} classes)` : 'Offline mode · Start local FastAPI server for live AI predictions'}
        action={<RangeSelect value={diseaseRange} onChange={setDiseaseRange} />}
      >
        <Result preview={pendingSlots.disease ? null : activeUploadPreview} result={currentDisease} analyzing={busy || analyzingSelected || analyzingCapture} analyzingLabel={apiHealth.ok ? 'Running AI disease analysis…' : 'Running analysis…'} />
        <TrendChart data={diseasePoints} label="Disease confidence" range={diseaseRange} unit="%" height={175} />
        <h3 className="subheading">Previous Results</h3><ResultHistory key={`disease-${analysisFilter}`} results={pendingSlots.disease || activeUploadPreview || activeDiseasePreview ? disease : disease.slice(1)} />
      </Panel>
    </div>
  </>
}
