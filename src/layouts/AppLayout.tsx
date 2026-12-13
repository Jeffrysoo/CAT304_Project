import { useEffect, useState } from 'react'
import { Activity, Bell, CalendarDays, ChevronsUpDown, CloudSun, Cpu, Ellipsis, FlaskConical, House, Leaf, Settings, Sprout, Timer, Wifi, WifiOff, X, type LucideIcon } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { ConfirmationDialog, FeedbackToast } from '../components/kit'
import { useFarm } from '../hooks/useFarm'
import { deviceConnection } from '../services/devices'
import { changeSettings } from '../services/farm'
import { cloudReadingIsFresh } from '../services/sensors'
import { dateText } from '../utils/format'

export const pages: { to: string; title: string; icon: LucideIcon; mobile?: string }[] = [
  { to: '/', title: 'Overview', icon: House, mobile: 'Home' }, { to: '/environment', title: 'Environment', icon: Activity, mobile: 'Monitor' },
  { to: '/plant-health', title: 'Plant Health', icon: Sprout, mobile: 'Plant Health' }, { to: '/automation', title: 'Automation', icon: Timer, mobile: 'Automation' },
  { to: '/weather', title: 'Weather', icon: CloudSun }, { to: '/history', title: 'History', icon: CalendarDays },
  { to: '/alerts', title: 'Alerts', icon: Bell }, { to: '/devices', title: 'Devices', icon: Cpu },
  { to: '/settings', title: 'Settings', icon: Settings },
]

export function AppLayout() {
  const { state, cloudSensors, now, feedback, dismiss, change, persistenceError } = useFarm()
  const [moreOpen, setMoreOpen] = useState(false)
  const [confirmMode, setConfirmMode] = useState(false)
  const { pathname, hash } = useLocation()
  const current = pages.find(page => page.to === pathname) ?? pages[0]
  const unread = state.alerts.filter(alert => !alert.read).length
  const online = deviceConnection(state, 'controller') === 'online'
  const cloudReadings = Object.values(cloudSensors.latest)
  const cloudOnly = !state.settings.demo && !online && cloudReadings.length > 0
  const cloudFresh = cloudOnly && cloudReadings.some(reading => cloudReadingIsFresh(reading, now))
  const ConnectionIcon = online || cloudFresh ? Wifi : WifiOff
  const connectionLabel = cloudOnly ? cloudFresh ? 'Remote readings live' : 'Remote readings outdated' : online ? 'System online' : 'System offline'
  useEffect(() => {
    if (!hash) window.scrollTo({ top: 0 })
    document.title = `${current.title} · HarvestGuard`
  }, [current, hash])
  useEffect(() => {
    if (!moreOpen) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMoreOpen(false) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [moreOpen])

  return <div className="app-shell">
    <a className="skip-link" href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content')?.focus() }}>Skip to content</a>
    <aside className="sidebar">
      <Link className="brand" to="/" aria-label="HarvestGuard home"><span className="brand-mark"><Leaf size={25} strokeWidth={1.8} /></span><span><strong>HarvestGuard</strong><small>Grow smarter, naturally.</small></span></Link>
      <nav aria-label="Farm navigation" className="side-nav">
        <div className="side-caption">Farm workspace</div>
        {pages.map(({ to, title, icon: Icon }) => <NavLink key={to} to={to} end={to === '/'}><Icon size={19} strokeWidth={1.75} /><span>{title}</span>{to === '/alerts' && unread > 0 && <span className="nav-count">{unread}</span>}</NavLink>)}
      </nav>
      <div className="sidebar-bottom">
        <Link to={cloudOnly ? '/environment' : '/devices'} className="connection-card"><span className="connection-icon"><ConnectionIcon size={16} /></span><span><strong>{connectionLabel}</strong><small>{cloudOnly ? 'Sensor readings' : 'Connected devices'}</small></span><span className={`connection-dot ${online || cloudFresh ? '' : 'is-offline'}`} /></Link>
        <Link to="/settings" className="side-profile"><span className="avatar">FM</span><span><strong>Farm Manager</strong><small>Farm workspace</small></span><ChevronsUpDown size={16} aria-hidden="true" /></Link>
      </div>
    </aside>
    <div className="main-shell">
      <header className="topbar">
        <div className="topbar-title"><Link className="brand-mark mobile-brand" to="/" aria-label="HarvestGuard home"><Leaf size={20} /></Link><span>{current.title}</span><span className="topbar-date"><CalendarDays size={16} />{dateText(now, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
        <div className="topbar-actions">
          <button type="button" className={`demo-indicator ${!state.settings.demo ? 'demo-indicator--paused' : ''}`} onClick={() => setConfirmMode(true)}><FlaskConical size={15} /> <span>{state.settings.demo ? 'Demo Mode' : 'Live Mode'}</span></button>
          <Link to="/alerts" className="icon-button notification-button" aria-label={`Alerts, ${unread} unread`}><Bell size={20} strokeWidth={1.8} />{unread > 0 && <span>{unread > 99 ? '99+' : unread}</span>}</Link>
          <Link className="avatar topbar-avatar" to="/settings" aria-label="Farm Manager settings">FM</Link>
        </div>
      </header>
      <main className="main-content" id="main-content" tabIndex={-1}>
        {persistenceError && <p className="notice notice--warning" role="status">Browser storage is unavailable. Changes apply to this session.</p>}
        <Outlet />
      </main>
      <nav className="bottom-nav" aria-label="Mobile farm navigation">
        {pages.filter(page => page.mobile).map(({ to, mobile, icon: Icon }) => <NavLink key={to} to={to} end={to === '/'} onClick={() => setMoreOpen(false)}><Icon size={20} strokeWidth={1.8} /><span>{mobile}</span></NavLink>)}
        <button className={!current.mobile ? 'active' : ''} onClick={() => setMoreOpen(!moreOpen)} aria-expanded={moreOpen} aria-controls="mobile-more"><Ellipsis size={21} /><span>More</span></button>
      </nav>
      {moreOpen && <div id="mobile-more" className="mobile-more"><div><strong>More Pages</strong><button className="icon-button" onClick={() => setMoreOpen(false)} aria-label="Close more pages"><X size={20} /></button></div>{pages.filter(page => !page.mobile).map(({ to, title, icon: Icon }) => <NavLink key={to} to={to} onClick={() => setMoreOpen(false)}><Icon size={19} />{title}</NavLink>)}</div>}
      {feedback && <FeedbackToast feedback={feedback} dismiss={dismiss} />}
      {confirmMode && (
        <ConfirmationDialog
          title={state.settings.demo ? 'Switch to Live Mode?' : 'Switch to Demo Mode?'}
          description={state.settings.demo
            ? 'This pauses simulated sensors and devices so HarvestGuard reads from connected hardware.'
            : 'This enables simulated sensors, devices, and demo controls for testing.'}
          confirmLabel={state.settings.demo ? 'Switch to Live Mode' : 'Switch to Demo Mode'}
          onCancel={() => setConfirmMode(false)}
          onConfirm={() => {
            const nextDemo = !state.settings.demo
            change(
              (farm, at) => changeSettings(farm, { ...farm.settings, demo: nextDemo }, at),
              nextDemo ? 'Demo Mode enabled.' : 'Switched to Live Mode. Unconnected hardware will appear offline.',
            )
            setConfirmMode(false)
          }}
        />
      )}
    </div>
  </div>
}
