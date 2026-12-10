import { useId, useMemo } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { SENSORS, type TimeRange } from '../data/farm'
import type { SensorId, SensorSample, Settings } from '../types/farm'
import { axisTime, dateText, numberText, rangeStart, sensorUnit, sensorValue } from '../utils/format'
import { EmptyState } from './kit'

export interface ChartPoint { at: number; value: number | null }

export function useSensorPoints(samples: SensorSample[], id: SensorId, range: TimeRange, now: number, units: Settings['units']) {
  return useMemo(() => samples.filter(point => point.at >= rangeStart(range, now) && point.at <= now).map(point => ({
    at: point.at, value: point.values[id] === undefined ? null : sensorValue(id, point.values[id], units),
  })), [samples, id, range, now, units])
}

export function Sparkline({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return null
  const low = Math.min(...values)
  const high = Math.max(...values)
  const coordinates = values.map((value, i) => `${i / (values.length - 1) * 62},${high === low ? 16 : 29 - (value - low) / (high - low) * 23}`).join(' ')
  return <svg aria-hidden="true" className="sparkline" viewBox="0 0 62 34">
    <polygon points={`0,34 ${coordinates} 62,34`} fill={color} opacity=".09" />
    <polyline points={coordinates} fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

export function TrendChart({ data, range = 'day', color = '#4a8862', unit = '', label, height = 242 }: {
  data: ChartPoint[]; range?: TimeRange; color?: string; unit?: string; label: string; height?: number
}) {
  const gradient = useId().replaceAll(':', '')
  if (!data.some(point => point.value !== null)) return <EmptyState title="No chart data in this range" detail="Choose another period or wait for a valid reading." />
  const condensed = data.length > 240 ? data.filter((point, i) => i === 0 || i === data.length - 1 || point.value === null || data[i - 1].value === null || i % Math.ceil(data.length / 240) === 0) : data
  return <div className="chart" style={{ height }} role="img" aria-label={label + ' time series'}>
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <AreaChart data={condensed} margin={{ top: 10, left: 0, right: 12, bottom: 3 }}>
        <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity=".25" /><stop offset="100%" stopColor={color} stopOpacity=".02" /></linearGradient></defs>
        <CartesianGrid stroke="#e4ebe1" vertical={false} strokeDasharray="3 4" />
        <XAxis dataKey="at" type="number" domain={['dataMin', 'dataMax']} tickCount={5} minTickGap={29} tickFormatter={value => axisTime(Number(value), range)} axisLine={false} tickLine={false} tickMargin={11} tick={{ fontSize: 11, fill: '#637769' }} />
        <YAxis width={unit === 'lux' ? 47 : 38} tickCount={5} domain={['auto', 'auto']} axisLine={false} tickLine={false} tickMargin={6} tick={{ fontSize: 11, fill: '#637769' }} tickFormatter={value => numberText(Number(value))} />
        <Tooltip cursor={{ stroke: '#a5bfa8' }} labelFormatter={value => dateText(Number(value))} formatter={value => [`${numberText(Number(value), 2)}${unit ? ' ' + unit : ''}`, label]} contentStyle={{ border: '1px solid #e2e9dd', borderRadius: 12, boxShadow: '0 8px 22px #20352413', fontSize: 13 }} />
        <Area type="monotone" dataKey="value" stroke={color} strokeWidth={2.4} fill={`url(#${gradient})`} dot={condensed.filter(point => point.value !== null).length < 3} activeDot={{ r: 4 }} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  </div>
}

export function SensorChart({ id, data, range, units, height }: { id: SensorId; data: ChartPoint[]; range: TimeRange; units: Settings['units']; height?: number }) {
  return <TrendChart data={data} range={range} color={SENSORS[id].color} unit={sensorUnit(id, units)} label={SENSORS[id].label} height={height} />
}
