import { useEffect, useState } from 'react'
import { Activity, Bell, CalendarDays, ChevronDown, ChevronsUpDown, CloudSun, Cpu, Ellipsis, FlaskConical, House, Leaf, Settings, Sprout, Timer, Wifi, WifiOff, X, type LucideIcon } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { FeedbackToast } from '../components/kit'
import { useFarm } from '../hooks/useFarm'
import { changeSettings } from '../services/farm'
import { dateText } from '../utils/format'

export const pages: { to: string; title: string; icon: LucideIcon; mobile?: string }[] = [
  { to: '/', title: 'Overview', icon: House, mobile: 'Home' }, { to: '/environment', title: 'Environment', icon: Activity, mobile: 'Monitor' },
  { to: '/plant-health', title: 'Plant Health', icon: Sprout, mobile: 'Plant Health' }, { to: '/automation', title: 'Automation', icon: Timer, mobile: 'Automation' },
  { to: '/weather', title: 'Weather', icon: CloudSun }, { to: '/history', title: 'History', icon: CalendarDays },
  { to: '/alerts', title: 'Alerts', icon: Bell }, { to: '/devices', title: 'Devices', icon: Cpu },
  { to: '/settings', title: 'Settings', icon: Settings },
]

export function AppLayout() {
  const { state, now, feedback, dismiss, change, persistenceError } = useFarm()
  const [moreOpen, setMoreOpen] = useState(false)
  const { pathname, hash } = useLocation()
  const current = pages.find(page => page.to === pathname) ?? pages[0]
  const unread = state.alerts.filter(alert => !alert.read).length
  const online = state.devices.controller.connection === 'online'
  const ConnectionIcon = online ? Wifi : WifiOff
  const crops = [...new Set([state.settings.crop, 'Leafy greens', 'Herbs', 'Seedlings'])]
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
        <Link to="/devices" className="connection-card"><span className="connection-icon"><ConnectionIcon size={16} /></span><span><strong>{online ? 'System online' : 'Controller unavailable'}</strong><small>Simulated devices</small></span><span className={`connection-dot ${online ? '' : 'is-offline'}`} /></Link>
        <Link to="/settings" className="side-profile"><span className="avatar">DF</span><span><strong>Demo Farmer</strong><small>Farm workspace</small></span><ChevronsUpDown size={16} aria-hidden="true" /></Link>
      </div>
    </aside>
    <div className="main-shell">
      <header className="topbar">
        <div className="topbar-title"><Link className="brand-mark mobile-brand" to="/" aria-label="HarvestGuard home"><Leaf size={20} /></Link><span>{current.title}</span><span className="topbar-date"><CalendarDays size={16} />{dateText(now, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
        <div className="topbar-actions">
          <Link to="/settings#demo" className={`demo-indicator ${!state.settings.demo ? 'demo-indicator--paused' : ''}`}><FlaskConical size={15} /> <span>{state.settings.demo ? 'Demo Mode' : 'Demo Paused'}</span></Link>
          <div className="farm-select"><Sprout size={17} aria-hidden="true" /><select aria-label="Select crop" value={state.settings.crop} onChange={event => { const crop = event.target.value; change((farm, at) => changeSettings(farm, { ...farm.settings, crop }, at), 'Selected crop updated.') }}>{crops.map(crop => <option key={crop}>{crop}</option>)}</select><ChevronDown size={14} aria-hidden="true" /></div>
          <Link to="/alerts" className="icon-button notification-button" aria-label={`Alerts, ${unread} unread`}><Bell size={20} strokeWidth={1.8} />{unread > 0 && <span>{unread > 99 ? '99+' : unread}</span>}</Link>
          <Link className="avatar topbar-avatar" to="/settings" aria-label="Demo Farmer settings">DF</Link>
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
      {moreOpen && <div id="mobile-more" className="mobile-more"><div><strong>More pages</strong><button className="icon-button" onClick={() => setMoreOpen(false)} aria-label="Close more pages"><X size={20} /></button></div>{pages.filter(page => !page.mobile).map(({ to, title, icon: Icon }) => <NavLink key={to} to={to} onClick={() => setMoreOpen(false)}><Icon size={19} />{title}</NavLink>)}</div>}
      {feedback && <FeedbackToast feedback={feedback} dismiss={dismiss} />}
    </div>
  </div>
}
