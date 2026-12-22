import { useRef, useState } from 'react'

type Action = 'answer' | 'undo'
type Status = 'idle' | 'saving' | 'slow' | Action

/** В каждый момент есть максимум одно неподтверждённое действие.
 * При ошибке сохраняем исходный снимок (включая время и оценку) для повтора. */
export function useLessonWrite() {
  const [status, setStatus] = useState<Status>('idle')
  const busy = useRef(false)
  const retry = useRef<(() => void) | null>(null)

  function run<T>(action: Action, write: () => Promise<T>, saved: (value: T) => void) {
    if (busy.current) return
    busy.current = true
    const attempt = async () => {
      retry.current = null
      setStatus('saving')
      const timer = setTimeout(() => setStatus('slow'), 400)
      let value: T
      try {
        value = await write()
      } catch {
        retry.current = attempt
        setStatus(action)
        return
      } finally {
        clearTimeout(timer)
      }
      busy.current = false
      setStatus('idle')
      saved(value)
    }
    void attempt()
  }

  return { status, run, busy, retry: () => retry.current?.() }
}
