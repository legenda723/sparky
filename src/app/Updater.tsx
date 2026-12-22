import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { useRoute } from './routes'
import { useToast } from '../ui/Toast'
import {
  canApplyUpdate,
  decideUpdate,
  isUpdateBlocked,
  REOPEN_AFTER_HIDDEN_MS,
  setPendingUpdate,
  subscribeUpdateBlocked,
} from './updates'

const CHECK_EVERY_MS = 60 * 60_000

function checkForUpdate(registration?: ServiceWorkerRegistration) {
  // Не запускаем вторую установку, пока первая ждёт безопасного момента.
  if (registration && !registration.waiting && !registration.installing) {
    void registration.update().catch(() => {})
  }
}

/**
 * Новая версия скачивается в фоне (service worker). Включается при открытии
 * или по кнопке «Обновить» в тосте; посреди урока — никогда.
 */
export function Updater() {
  const toast = useToast()
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined)
  // Момент открытия; возврат после долгого сворачивания — тоже «открытие».
  const [openedAt, setOpenedAt] = useState(() => performance.now())
  const blocked = useSyncExternalStore(subscribeUpdateBlocked, isUpdateBlocked)
  const busy = useRoute() === 'lesson' || blocked
  // Даже старая кнопка лишь ставит запрос. Решение принимается по текущему экрану.
  const [requested, setRequested] = useState(false)
  const request = useCallback(() => setRequested(true), [])
  const [reload, setReload] = useState(false)
  const applying = useRef(false)

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    // Активация асинхронна. Пока она шла, владелец мог открыть редактор или урок.
    onNeedReload: () => setReload(true),
    onRegisteredSW(_url, r) {
      registration.current = r
      if (r) setInterval(() => checkForUpdate(r), CHECK_EVERY_MS)
    },
  })

  useEffect(() => {
    let hiddenAt = 0
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = performance.now()
        return
      }
      if (hiddenAt && performance.now() - hiddenAt >= REOPEN_AFTER_HIDDEN_MS) setOpenedAt(performance.now())
      checkForUpdate(registration.current)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    setPendingUpdate(needRefresh ? request : null)
    return () => setPendingUpdate(null)
  }, [needRefresh, request])

  useEffect(() => {
    if (busy || !canApplyUpdate(window.location.hash)) return
    if (reload) {
      window.location.reload()
      return
    }
    if (!needRefresh || applying.current) return
    const decision = decideUpdate(performance.now() - openedAt, busy)
    if (requested || decision === 'apply') {
      applying.current = true
      void updateServiceWorker(true).catch(() => {
        applying.current = false
        setRequested(false)
        toast({ message: 'Не удалось обновить Спарки', action: { label: 'Повторить', onClick: request } })
      })
    } else if (decision === 'prompt') {
      toast({
        message: 'Есть новая версия Спарки',
        action: { label: 'Обновить', onClick: request },
        durationMs: 8000,
      })
    }
  }, [needRefresh, openedAt, busy, toast, updateServiceWorker, requested, request, reload])

  return null
}
