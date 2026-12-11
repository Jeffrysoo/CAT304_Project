import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { SensorChart, TrendChart, type ChartPoint } from '../components/charts'
import { Button, EmptyState, PageHeading, Panel, RangeSelect } from '../components/kit'
import { DAY, HOUR, SENSORS, type TimeRange } from '../data/farm'
import { useFarm } from '../hooks/useFarm'
import { makeCsv, sensorRecords } from '../services/history'
import { sensorIds, type HistoryRecord, type RecordType, type SensorId } from '../types/farm'
import { dateText, fromLocalDateTime, localDay, numberText, rangeStart } from '../utils/format'

const labels: Record<RecordType, string> = {
  moisture: 'Soil moisture', temperature: 'Temperature', humidity: 'Air humidity', light: 'Light intensity', ph: 'Soil pH', reservoir: 'Water reservoir',
  freshness: 'Plant freshness', watering: 'Watering frequency', water: 'Estimated water consumption', fertilizer: 'Estimated fertilizer consumption',
  disease: 'Disease detection', camera: 'Camera', 'rain-skip': 'Rain postponement', device: 'Device', system: 'System',
}
const chartTypes = [...sensorIds, 'freshness', 'watering', 'water', 'fertilizer'] as const
type ChartType = typeof chartTypes[number]

function resourcePoints(records: HistoryRecord[], type: ChartType, from: number, to: number): ChartPoint[] {
  if (type === 'freshness') return records.filter(row => row.type === 'freshness' && row.source === 'AI model' && typeof row.value === 'number').map(row => ({ at: row.at, value: Number(row.value) })).sort((a, b) => a.at - b.at)
  const step = to - from > 2 * DAY ? DAY : HOUR
  const timezoneOffset = 8 * HOUR
  const bucketFor = (at: number) => Math.floor((at + timezoneOffset) / step) * step - timezoneOffset
  const buckets = new Map<number, number>()
  for (let at = bucketFor(from); at <= to; at += step) buckets.set(at, 0)
  for (const row of records) {
    if (row.type !== type) continue
    const value = type === 'watering' ? row.value === 'Started' ? 1 : 0 : typeof row.value === 'number' ? row.value : 0
    const bucket = bucketFor(row.at)
    buckets.set(bucket, (buckets.get(bucket) ?? 0) + value)
  }
  return [...buckets].map(([at, value]) => ({ at, value: Number(value.toFixed(3)) }))
}

export function History() {
  const { state, now, notify } = useFarm()
  const [range, setRange] = useState<TimeRange>('day')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [chartType, setChartType] = useState<ChartType>('moisture')
  const [filter, setFilter] = useState<RecordType | 'all'>('all')
  const [page, setPage] = useState(0)
  const from = startDate ? fromLocalDateTime(startDate + 'T00:00') : rangeStart(range, now)
  const to = endDate ? Math.min(now, fromLocalDateTime(endDate + 'T23:59') + 59_999) : now
  const chartRange = to - from > 7 * DAY ? 'month' : to - from > DAY ? 'week' : range
  const valid = Number.isFinite(from) && Number.isFinite(to) && from <= to && to - from <= 32 * DAY
  const isSensor = sensorIds.includes(chartType as SensorId)
  const units = state.settings.units
  const activeSamples = useMemo(() => valid ? state.samples.filter(sample => sample.at >= from && sample.at <= to) : [], [from, to, state.samples, valid])
  const activeRecords = useMemo(() => valid ? state.records.filter(row => row.at >= from && row.at <= to) : [], [from, to, state.records, valid])
  const records = useMemo(() => [...activeRecords, ...((filter === 'all' || sensorIds.includes(filter as SensorId)) ? sensorRecords(activeSamples) : [])]
    .filter(row => filter === 'all' || row.type === filter).sort((a, b) => b.at - a.at), [activeRecords, activeSamples, filter])
  const series = isSensor ? activeSamples.map(sample => {
    const reading = sample.values[chartType as SensorId]
    return { at: sample.at, value: reading === undefined ? null : chartType === 'temperature' && units === 'imperial' ? reading * 1.8 + 32 : reading }
  }) : valid ? resourcePoints(activeRecords, chartType, from, to) : []
  const lastPage = Math.max(0, Math.ceil(records.length / 20) - 1)
  const visiblePage = Math.min(page, lastPage)
  const exportRecords = () => {
    const url = URL.createObjectURL(new Blob(['\uFEFF', makeCsv(records)], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'harvestguard-history-' + localDay(now) + '.csv'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    notify(`${numberText(records.length)} records exported.`)
  }
  return <>
    <PageHeading title="Farm history" description="Review trends and export plant photo results and farm activity." action={<Button icon={Download} variant="primary" disabled={records.length === 0} onClick={exportRecords}>Export CSV</Button>} />
    <Panel title="Historical analytics" subtitle="Choose a metric and timeframe. Resource consumption is estimated." action={<RangeSelect value={range} onChange={value => { setRange(value); setStartDate(''); setEndDate(''); setPage(0) }} />}>
      <div className="filter-line form-grid">
        <label>Chart measurement<select value={chartType} onChange={event => setChartType(event.target.value as ChartType)}>{chartTypes.map(type => <option key={type} value={type}>{type === 'freshness' ? 'Freshness model confidence' : labels[type]}</option>)}</select></label>
        <label>From date<input type="date" min={localDay(now - 30 * DAY)} max={localDay(now)} value={startDate} onChange={event => { setStartDate(event.target.value); setPage(0) }} /></label>
        <label>Through date<input type="date" min={localDay(now - 30 * DAY)} max={localDay(now)} value={endDate} onChange={event => { setEndDate(event.target.value); setPage(0) }} /></label>
      </div>
      {!valid && <p className="notice notice--warning" role="alert">Choose a start date before the end date within the available 30-day history.</p>}
      {isSensor ? <SensorChart id={chartType as SensorId} data={series} range={chartRange} units={units} /> : <TrendChart data={series} label={chartType === 'freshness' ? 'Freshness model confidence' : labels[chartType]} range={chartRange} unit={chartType === 'water' ? 'L' : chartType === 'fertilizer' ? 'mL' : chartType === 'freshness' ? '%' : 'sessions'} />}
    </Panel>
    <Panel title="Historical records" subtitle={numberText(records.length) + ' records · Malaysia time'} className="section-block" action={<label className="select-wrap"><span className="sr-only">Filter record type</span><select value={filter} onChange={event => { setFilter(event.target.value as RecordType | 'all'); setPage(0) }}><option value="all">All record types</option>{Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>}>
      {records.length ? <>
        <div className="table-wrap"><table><thead><tr><th>Date and time</th><th>Event type</th><th>Recorded value</th><th>Status</th><th>Source</th><th>Description</th></tr></thead>
          <tbody>{records.slice(visiblePage * 20, visiblePage * 20 + 20).map(row => <tr key={row.id}>
            <td data-label="Date and time">{dateText(row.at)}</td><td data-label="Event type">{labels[row.type]}</td><td data-label="Recorded value">{typeof row.value === 'number' ? numberText(row.value, 3) : row.value}{sensorIds.includes(row.type as SensorId) ? ' ' + SENSORS[row.type as SensorId].unit : row.type === 'water' ? ' L' : row.type === 'fertilizer' && typeof row.value === 'number' ? ' mL' : ''}</td><td data-label="Status">{row.status}</td><td data-label="Source">{row.source}</td><td data-label="Description">{row.description}</td>
          </tr>)}</tbody></table></div>
        <div className="pagination"><Button disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)}>Previous</Button><span>Page {visiblePage + 1} of {lastPage + 1}</span><Button disabled={visiblePage >= lastPage} onClick={() => setPage(visiblePage + 1)}>Next</Button></div>
      </> : <EmptyState title="No matching records" detail="Try another date range or record type." />}
    </Panel>
  </>
}
