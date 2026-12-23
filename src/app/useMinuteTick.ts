import { useEffect, useReducer } from 'react'
import { now } from '../srs/clock'

/** Обновляем сроки на границе минуты (в том числе в 04:00) и при возвращении в приложение. */
export function useMinuteTick() {
  const [tick, refresh] = useReducer((t: number) => t + 1, 0)
  useEffect(() => {
    let timer: number
    const schedule = () => {
      timer = window.setTimeout(bump, 60_000 - now().getTime() % 60_000)
    }
    const bump = () => {
      window.clearTimeout(timer)
      refresh()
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
  return { tick, refresh }
}

/** Срок короткого шага может быть посередине минуты. Ставим один таймер на ближайший. */
export function useStepDeadline(deadline: number | undefined, refresh: () => void) {
  useEffect(() => {
    if (deadline === undefined) return
    let timer: number
    const check = () => {
      const left = deadline - now().getTime()
      if (left <= 0) refresh()
      else timer = window.setTimeout(check, Math.min(left, 86_400_000))
    }
    check()
    return () => window.clearTimeout(timer)
  }, [deadline, refresh])
}
