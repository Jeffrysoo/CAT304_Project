import { useContext } from 'react'
import { FarmContext } from '../context/FarmContext'

export function useFarm() {
  const farm = useContext(FarmContext)
  if (!farm) throw new Error('FarmProvider is required.')
  return farm
}
