import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, MapPin, Search } from 'lucide-react'
import { LOCATIONS } from '../data/farm'
import { searchWeatherLocations } from '../services/weatherApi'
import type { WeatherCoordinates } from '../types/farm'
import { Button } from './kit'

type LocationSearchResult = {
  query: string
  matches: Awaited<ReturnType<typeof searchWeatherLocations>>
  failed?: boolean
}

export function WeatherLocationPicker({ location, onSelect }: {
  location: string
  onSelect: (location: string, coordinates?: WeatherCoordinates) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<LocationSearchResult>()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const panelId = useId()
  const term = query.trim()
  const matchingPresets = LOCATIONS.filter(preset => preset.toLowerCase().includes(term.toLowerCase()))
  const currentResult = result?.query === term ? result : undefined
  const matches = currentResult?.matches ?? []
  const searching = term.length >= 2 && !currentResult

  useEffect(() => {
    if (!open) return
    input.current?.focus()
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])

  useEffect(() => {
    if (!open || term.length < 2) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void searchWeatherLocations(term, controller.signal)
        .then(matches => {
          if (!controller.signal.aborted) setResult({ query: term, matches })
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult({ query: term, matches: [], failed: true })
        })
    }, 300)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [open, term])

  const select = (label: string, coordinates?: WeatherCoordinates) => {
    onSelect(label, coordinates)
    setOpen(false)
    trigger.current?.focus()
  }

  const openSearch = () => {
    setQuery('')
    setOpen(true)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (open && event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      trigger.current?.focus()
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    if (!open) {
      event.preventDefault()
      openSearch()
      return
    }
    const options = Array.from(list.current?.querySelectorAll('button') ?? [])
    const focused = options.findIndex(option => option === document.activeElement)
    const next = event.key === 'ArrowDown' ? focused + 1 : focused < 0 ? options.length - 1 : focused - 1
    const nextElement = options[next] ?? input.current
    event.preventDefault()
    nextElement?.focus()
  }

  return (
    <div ref={root} className="weather-location-picker" onKeyDown={handleKeyDown} onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }}>
      <button
        ref={trigger}
        type="button"
        className="weather-location-trigger"
        aria-label={`Forecast location, ${location}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => { if (open) setOpen(false); else openSearch() }}
      >
        <MapPin size={18} aria-hidden="true" />
        <span>{location}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && <div id={panelId} className="weather-location-panel">
        <label className="weather-location-search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Search locations</span>
          <input
            ref={input}
            type="search"
            value={query}
            autoComplete="off"
            placeholder="Search city or town"
            onChange={event => setQuery(event.target.value)}
          />
        </label>
        <ul ref={list} className="weather-location-results" aria-label="Matching locations">
          {matchingPresets.map(label => (
            <li key={label}><Button variant="plain" onClick={() => select(label)}>{label}</Button></li>
          ))}
          {matches.filter(match => !matchingPresets.includes(match.label)).map(({ id, label, coordinates }) => (
            <li key={id}><Button variant="plain" onClick={() => select(label, coordinates)}>{label}</Button></li>
          ))}
        </ul>
        <span className="weather-location-status" role="status">
          {searching ? 'Searching locations…'
            : currentResult?.failed ? 'Location search unavailable. Try again in a moment.'
            : matchingPresets.length === 0 && matches.length === 0
              ? term.length < 2 ? 'Enter at least two characters.' : 'No matching locations.'
              : null}
        </span>
      </div>}
    </div>
  )
}
