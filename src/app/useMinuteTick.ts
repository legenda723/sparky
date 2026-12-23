import { useEffect, useState } from 'react'
import { now } from '../srs/clock'

/** Обновляем сроки на границе минуты (в том числе в 04:00) и при возвращении в приложение. */
export function useMinuteTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let timer: number
    const schedule = () => {
      timer = window.setTimeout(bump, 60_000 - now().getTime() % 60_000)
    }
    const bump = () => {
      window.clearTimeout(timer)
      setTick((t) => t + 1)
      schedule()
    }
    const onVisible = () => document.visibilityState === 'visible' && bump()
    schedule()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return tick
}
