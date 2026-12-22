import { useLayoutEffect, useRef, useState } from 'react'
import type { SheetHandle } from '../ui/SheetFrame'

/** Обе кнопки и быстрые касания делят один замок до полного закрытия листа.
 * При ошибке открытый редактор остаётся с введёнными данными. */
export function useEditorSave(open: boolean) {
  const [failed, setFailed] = useState(false)
  const sheet = useRef<SheetHandle>(null)
  const locked = useRef(false)
  const [saving, setSaving] = useState(false)

  useLayoutEffect(() => {
    if (!open) {
      setFailed(false)
      locked.current = false
      setSaving(false)
    }
  }, [open])

  async function submit<T>(write: () => Promise<T>, saved?: (value: T) => void) {
    if (!open || locked.current) return
    locked.current = true
    setFailed(false)
    setSaving(true)
    let result: T
    try {
      result = await write()
    } catch {
      locked.current = false
      setSaving(false)
      setFailed(true)
      return
    }
    await sheet.current?.dismiss()
    saved?.(result)
  }

  return { sheet, saving, failed, submit }
}
