import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import '@fontsource-variable/inter'
import '@fontsource-variable/fraunces'
import './styles/app.css'
import { FarmProvider } from './context/FarmProvider'
import { AppLayout } from './layouts/AppLayout'
import { LoadingSkeleton } from './components/kit'
import { Overview } from './pages/Overview'

const Environment = lazy(() => import('./pages/Environment').then(module => ({ default: module.Environment })))
const PlantHealth = lazy(() => import('./pages/PlantHealth').then(module => ({ default: module.PlantHealth })))
const Automation = lazy(() => import('./pages/Automation').then(module => ({ default: module.Automation })))
const Weather = lazy(() => import('./pages/Weather').then(module => ({ default: module.Weather })))
const History = lazy(() => import('./pages/History').then(module => ({ default: module.History })))
const Alerts = lazy(() => import('./pages/Alerts').then(module => ({ default: module.Alerts })))
const Devices = lazy(() => import('./pages/Devices').then(module => ({ default: module.Devices })))
const Settings = lazy(() => import('./pages/Settings').then(module => ({ default: module.Settings })))

const root = document.getElementById('root')
if (!root) throw new Error('HarvestGuard root element is missing.')

createRoot(root).render(<StrictMode><HashRouter><FarmProvider><Suspense fallback={<div className="initial-loading"><LoadingSkeleton label="Opening HarvestGuard…" /></div>}><Routes>
  <Route element={<AppLayout />}>
    <Route index element={<Overview />} />
    <Route path="environment" element={<Environment />} />
    <Route path="plant-health" element={<PlantHealth />} />
    <Route path="automation" element={<Automation />} />
    <Route path="weather" element={<Weather />} />
    <Route path="history" element={<History />} />
    <Route path="alerts" element={<Alerts />} />
    <Route path="devices" element={<Devices />} />
    <Route path="settings" element={<Settings />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Route>
</Routes></Suspense></FarmProvider></HashRouter></StrictMode>)
