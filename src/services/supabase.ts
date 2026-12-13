import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { sensorIds, type Alert, type AnalysisResult, type HistoryRecord, type LiveHardwareSnapshot, type SensorSample, type Settings, type Snapshot } from '../types/farm'

const FARM_ID = 'default'
const SNAPSHOT_BUCKET = 'plant-snapshots'

let client: SupabaseClient | null = null

function getCredentials(): { url: string; key: string } | null {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env
  const url = env?.VITE_SUPABASE_URL?.trim()
  const key = (env?.VITE_SUPABASE_PUBLISHABLE_KEY ?? env?.VITE_SUPABASE_ANON_KEY)?.trim()
  if (!url || !key) return null
  return { url, key }
}

export function isSupabaseConfigured(): boolean {
  return getCredentials() !== null
}

export function getSupabaseClient(): SupabaseClient | null {
  if (client) return client
  const creds = getCredentials()
  if (!creds) return null
  client = createClient(creds.url, creds.key)
  return client
}

export interface RemoteCommand {
  id: string
  commandType: 'actuator' | 'emergency'
  actuator?: 'pump' | 'dispenser'
  action?: 'start' | 'stop'
  durationSec?: number
  dosageMl?: number
  emergencyActive?: boolean
  status: 'pending' | 'dispatched'
  createdAt: number
}

export interface SupabaseHydration {
  settings: Settings | null
  liveHardware: LiveHardwareSnapshot | null
  analyses: AnalysisResult[]
  snapshots: Snapshot[]
  alerts: Alert[]
  records: HistoryRecord[]
  samples: SensorSample[]
}

function mapAnalysisRow(row: Record<string, unknown>): AnalysisResult {
  return {
    id: String(row.id),
    kind: row.kind === 'freshness' ? 'freshness' : 'disease',
    label: String(row.label),
    score: typeof row.score === 'number' ? row.score : null,
    at: Date.parse(String(row.analyzed_at)),
    source: String(row.source),
    explanation: String(row.explanation),
    attention: Boolean(row.attention),
    live: true,
  }
}

function mapSnapshotRow(row: Record<string, unknown>): Snapshot {
  return {
    id: String(row.id),
    at: Date.parse(String(row.captured_at)),
    image: 0,
    imageUrl: String(row.public_url),
    filename: String(row.filename),
    live: true,
  }
}

function mapAlertRow(row: Record<string, unknown>): Alert {
  return {
    id: String(row.id),
    key: typeof row.alert_key === 'string' ? row.alert_key : undefined,
    category: String(row.category) as Alert['category'],
    title: String(row.title),
    description: String(row.description),
    severity: String(row.severity) as Alert['severity'],
    at: Date.parse(String(row.created_at)),
    read: Boolean(row.read),
    acknowledged: Boolean(row.acknowledged),
    resolved: Boolean(row.resolved),
    route: String(row.route),
    live: true,
  }
}

function mapRecordRow(row: Record<string, unknown>): HistoryRecord {
  return {
    id: String(row.id),
    at: Date.parse(String(row.recorded_at)),
    type: String(row.record_type) as HistoryRecord['type'],
    value: typeof row.value_num === 'number' ? row.value_num : String(row.value_text),
    status: String(row.status),
    source: String(row.source) as HistoryRecord['source'],
    description: String(row.description),
    live: true,
  }
}

function mapSampleRow(row: Record<string, unknown>): SensorSample {
  const values: SensorSample['values'] = {}
  for (const id of sensorIds) {
    const val = row[id]
    if (typeof val === 'number') values[id] = val
  }
  return { at: Date.parse(String(row.recorded_at)), values, live: true }
}

function mapCommandRow(row: Record<string, unknown>): RemoteCommand {
  return {
    id: String(row.id),
    commandType: row.command_type === 'emergency' ? 'emergency' : 'actuator',
    actuator: row.actuator === 'pump' || row.actuator === 'dispenser' ? row.actuator : undefined,
    action: row.action === 'start' || row.action === 'stop' ? row.action : undefined,
    durationSec: typeof row.duration_sec === 'number' ? row.duration_sec : undefined,
    dosageMl: typeof row.dosage_ml === 'number' ? row.dosage_ml : undefined,
    emergencyActive: typeof row.emergency_active === 'boolean' ? row.emergency_active : undefined,
    status: row.status === 'dispatched' ? 'dispatched' : 'pending',
    createdAt: Date.parse(String(row.created_at)),
  }
}

export async function loadSupabaseHydration(): Promise<SupabaseHydration | null> {
  const supabase = getSupabaseClient()
  if (!supabase) return null

  try {
    const [settingsRes, deviceStatusRes, analysesRes, snapshotsRes, alertsRes, recordsRes, samplesRes] = await Promise.all([
      supabase.from('settings').select('settings').eq('farm_id', FARM_ID).maybeSingle(),
      supabase.from('device_status').select('snapshot').eq('farm_id', FARM_ID).maybeSingle(),
      supabase.from('plant_analyses').select('*').eq('farm_id', FARM_ID).order('analyzed_at', { ascending: false }).limit(150),
      supabase.from('images').select('*').eq('farm_id', FARM_ID).order('captured_at', { ascending: false }).limit(24),
      supabase.from('alerts').select('*').eq('farm_id', FARM_ID).order('created_at', { ascending: false }).limit(100),
      supabase.from('activity_records').select('*').eq('farm_id', FARM_ID).order('recorded_at', { ascending: false }).limit(200),
      supabase.from('sensor_readings').select('*').eq('farm_id', FARM_ID).order('recorded_at', { ascending: false }).limit(500),
    ])

    const settings = settingsRes.data?.settings ? (settingsRes.data.settings as Settings) : null
    const liveHardware = deviceStatusRes.data?.snapshot ? (deviceStatusRes.data.snapshot as LiveHardwareSnapshot) : null
    const analyses = (analysesRes.data ?? []).map(row => mapAnalysisRow(row as Record<string, unknown>))
    const snapshots = (snapshotsRes.data ?? []).map(row => mapSnapshotRow(row as Record<string, unknown>))
    const alerts = (alertsRes.data ?? []).map(row => mapAlertRow(row as Record<string, unknown>))
    const records = (recordsRes.data ?? []).map(row => mapRecordRow(row as Record<string, unknown>))
    const samples = (samplesRes.data ?? []).map(row => mapSampleRow(row as Record<string, unknown>)).reverse()

    return { settings, liveHardware, analyses, snapshots, alerts, records, samples }
  } catch (err) {
    console.warn('Supabase hydration failed:', err)
    return null
  }
}

export interface SupabaseRealtimeHandlers {
  onSettings(settings: Settings): void
  onDeviceStatus?(snapshot: LiveHardwareSnapshot): void
  onRemoteCommand?(cmd: RemoteCommand): void
  onAnalysis(item: AnalysisResult): void
  onSnapshot(item: Snapshot): void
  onAlert(item: Alert): void
  onRecord(item: HistoryRecord): void
  onSample(item: SensorSample): void
}

export function subscribeToSupabaseRealtime(handlers: SupabaseRealtimeHandlers): () => void {
  const supabase = getSupabaseClient()
  if (!supabase) return () => {}

  const channel = supabase
    .channel('harvestguard-live-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'settings', filter: `farm_id=eq.${FARM_ID}` }, payload => {
      const next = (payload.new as { settings?: Settings } | null)?.settings
      if (next) handlers.onSettings(next)
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'plant_analyses', filter: `farm_id=eq.${FARM_ID}` }, payload => {
      const row = payload.new as Record<string, unknown> | null
      if (row?.id) handlers.onAnalysis(mapAnalysisRow(row))
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'images', filter: `farm_id=eq.${FARM_ID}` }, payload => {
      const row = payload.new as Record<string, unknown> | null
      if (row?.id) handlers.onSnapshot(mapSnapshotRow(row))
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'alerts', filter: `farm_id=eq.${FARM_ID}` }, payload => {
      const row = payload.new as Record<string, unknown> | null
      if (row?.id) handlers.onAlert(mapAlertRow(row))
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'activity_records', filter: `farm_id=eq.${FARM_ID}` }, payload => {
      const row = payload.new as Record<string, unknown> | null
      if (row?.id) handlers.onRecord(mapRecordRow(row))
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'sensor_readings', filter: `farm_id=eq.${FARM_ID}` }, payload => {
      const row = payload.new as Record<string, unknown> | null
      if (row?.recorded_at) handlers.onSample(mapSampleRow(row))
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'device_status', filter: `farm_id=eq.${FARM_ID}` }, payload => {
      const snapshot = (payload.new as { snapshot?: LiveHardwareSnapshot } | null)?.snapshot
      if (snapshot && handlers.onDeviceStatus) handlers.onDeviceStatus(snapshot)
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'actuator_commands', filter: `farm_id=eq.${FARM_ID}` }, payload => {
      const row = payload.new as Record<string, unknown> | null
      if (row?.id && row.status === 'pending' && handlers.onRemoteCommand) {
        handlers.onRemoteCommand(mapCommandRow(row))
      }
    })
    .subscribe()

  return () => {
    void supabase.removeChannel(channel)
  }
}

export async function saveFarmSettingsToSupabase(settings: Settings): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  try {
    const { error } = await supabase.from('settings').upsert(
      { farm_id: FARM_ID, settings, updated_at: new Date().toISOString() },
      { onConflict: 'farm_id' },
    )
    if (error) console.warn('Supabase settings save error:', error.message)
  } catch (err) {
    console.warn('Supabase settings save failed:', err)
  }
}

export async function saveAnalysesToSupabase(results: AnalysisResult[]): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase || results.length === 0) return
  try {
    const rows = results.map(item => ({
      id: item.id,
      farm_id: FARM_ID,
      kind: item.kind,
      label: item.label,
      score: item.score,
      source: item.source,
      explanation: item.explanation,
      attention: item.attention,
      analyzed_at: new Date(item.at).toISOString(),
    }))
    const { error } = await supabase.from('plant_analyses').upsert(rows, { onConflict: 'id' })
    if (error) console.warn('Supabase analyses save error:', error.message)
  } catch (err) {
    console.warn('Supabase analyses save failed:', err)
  }
}

export async function uploadSnapshotToSupabase(blob: Blob, snapshot: Pick<Snapshot, 'id' | 'at' | 'filename'>): Promise<string | null> {
  const supabase = getSupabaseClient()
  if (!supabase) return null
  try {
    const filename = snapshot.filename ?? 'esp32-capture.jpg'
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_')
    const storagePath = `${FARM_ID}/${snapshot.id}-${safeName}`
    const { error: uploadError } = await supabase.storage
      .from(SNAPSHOT_BUCKET)
      .upload(storagePath, blob, { contentType: blob.type || 'image/jpeg', upsert: true })
    if (uploadError) {
      console.warn('Supabase snapshot upload error:', uploadError.message)
      return null
    }
    const { data: publicData } = supabase.storage.from(SNAPSHOT_BUCKET).getPublicUrl(storagePath)
    const publicUrl = publicData.publicUrl
    const { error: rowError } = await supabase.from('images').upsert(
      {
        id: snapshot.id,
        farm_id: FARM_ID,
        storage_path: storagePath,
        public_url: publicUrl,
        filename,
        captured_at: new Date(snapshot.at).toISOString(),
      },
      { onConflict: 'id' },
    )
    if (rowError) console.warn('Supabase snapshot metadata error:', rowError.message)
    return publicUrl
  } catch (err) {
    console.warn('Supabase snapshot upload failed:', err)
    return null
  }
}

export async function saveSensorSampleToSupabase(sample: SensorSample): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  try {
    const { error } = await supabase.from('sensor_readings').insert({
      farm_id: FARM_ID,
      recorded_at: new Date(sample.at).toISOString(),
      moisture: sample.values.moisture ?? null,
      temperature: sample.values.temperature ?? null,
      humidity: sample.values.humidity ?? null,
      light: sample.values.light ?? null,
      ph: sample.values.ph ?? null,
      reservoir: sample.values.reservoir ?? null,
    })
    if (error) console.warn('Supabase sensor reading insert error:', error.message)
  } catch (err) {
    console.warn('Supabase sensor reading insert failed:', err)
  }
}

export async function saveActivityRecordsToSupabase(records: HistoryRecord[]): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase || records.length === 0) return
  try {
    const rows = records.map(row => ({
      id: row.id,
      farm_id: FARM_ID,
      record_type: row.type,
      value_text: String(row.value),
      value_num: typeof row.value === 'number' ? row.value : null,
      status: row.status,
      source: row.source,
      description: row.description,
      recorded_at: new Date(row.at).toISOString(),
    }))
    const { error } = await supabase.from('activity_records').upsert(rows, { onConflict: 'id' })
    if (error) console.warn('Supabase activity records save error:', error.message)
  } catch (err) {
    console.warn('Supabase activity records save failed:', err)
  }
}

export async function saveAlertsToSupabase(alerts: Alert[]): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase || alerts.length === 0) return
  try {
    const rows = alerts.map(alert => ({
      id: alert.id,
      farm_id: FARM_ID,
      alert_key: alert.key ?? null,
      category: alert.category,
      title: alert.title,
      description: alert.description,
      severity: alert.severity,
      route: alert.route,
      read: alert.read,
      acknowledged: alert.acknowledged,
      resolved: Boolean(alert.resolved),
      created_at: new Date(alert.at).toISOString(),
    }))
    const { error } = await supabase.from('alerts').upsert(rows, { onConflict: 'id' })
    if (error) console.warn('Supabase alerts save error:', error.message)
  } catch (err) {
    console.warn('Supabase alerts save failed:', err)
  }
}

export async function saveDeviceStatusToSupabase(snapshot: LiveHardwareSnapshot): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  try {
    const { error } = await supabase.from('device_status').upsert(
      { farm_id: FARM_ID, snapshot, updated_at: new Date().toISOString() },
      { onConflict: 'farm_id' },
    )
    if (error) console.warn('Supabase device_status save error:', error.message)
  } catch (err) {
    console.warn('Supabase device_status save failed:', err)
  }
}

export async function enqueueRemoteCommandToSupabase(
  cmd: Omit<RemoteCommand, 'id' | 'status' | 'createdAt'>,
): Promise<boolean> {
  const supabase = getSupabaseClient()
  if (!supabase) return false
  try {
    const id = `cmd-${Date.now()}-${globalThis.crypto.randomUUID()}`
    const { error } = await supabase.from('actuator_commands').insert({
      id,
      farm_id: FARM_ID,
      command_type: cmd.commandType,
      actuator: cmd.actuator ?? null,
      action: cmd.action ?? null,
      duration_sec: cmd.durationSec ?? null,
      dosage_ml: cmd.dosageMl ?? null,
      emergency_active: cmd.emergencyActive ?? null,
      status: 'pending',
    })
    if (error) {
      console.warn('Supabase remote command enqueue error:', error.message)
      return false
    }
    return true
  } catch (err) {
    console.warn('Supabase remote command enqueue failed:', err)
    return false
  }
}

export async function markRemoteCommandDispatched(id: string): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  try {
    const { error } = await supabase.from('actuator_commands').update({ status: 'dispatched' }).eq('id', id)
    if (error) console.warn('Supabase remote command update error:', error.message)
  } catch (err) {
    console.warn('Supabase remote command update failed:', err)
  }
}
