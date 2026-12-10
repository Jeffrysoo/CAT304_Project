import { Camera, CameraOff } from 'lucide-react'
import type { Snapshot } from '../types/farm'
import { dateText } from '../utils/format'
import { EmptyState } from './kit'

const mediaRoot = new URL(import.meta.env.BASE_URL + 'media/', document.baseURI)
export const CAMERA_IMAGE = new URL('demo-camera.webp', mediaRoot).href
export const HERO_IMAGE = new URL('botanical-hero.webp', mediaRoot).href

export function CameraPreview({ snapshot, online, compact = false }: { snapshot?: Snapshot; online: boolean; compact?: boolean }) {
  if (!snapshot) return <EmptyState title={online ? 'No snapshots yet' : 'Camera disconnected'} detail={online ? 'Capture an image to start your gallery.' : 'Restore the simulated camera connection in Devices.'} icon={online ? Camera : CameraOff} />
  return <figure className={`camera-preview ${compact ? 'camera-preview--compact' : ''} ${snapshot.image === 1 ? 'camera-preview--alternate' : ''}`}>
    <img src={snapshot.image === 1 ? HERO_IMAGE : CAMERA_IMAGE} alt="Simulated camera snapshot of young green plants growing in soil" />
    <span className="camera-tag"><span />{online ? 'Demo snapshot' : 'Saved snapshot'}</span>
    <figcaption><Camera size={15} aria-hidden="true" />{dateText(snapshot.at)}</figcaption>
  </figure>
}
