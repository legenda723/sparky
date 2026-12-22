import { useLayoutEffect } from 'react'
import { parseRoute } from './routes'

// Когда включать новую версию приложения (SPEC 8.3): при открытии — сразу, во время работы — по кнопке, посреди урока — никогда.

/** Сколько после открытия новая версия включается сама, без вопроса. */
export const AUTO_APPLY_MS = 10_000
/** Сколько приложение должно пробыть свёрнутым, чтобы возврат считался новым открытием. */
export const REOPEN_AFTER_HIDDEN_MS = 60_000

export type UpdateDecision = 'apply' | 'prompt' | 'wait'

/** Что делать с готовой новой версией. `sinceOpenMs` — сколько прошло с открытия (или возврата в приложение). */
export function decideUpdate(sinceOpenMs: number, busy: boolean): UpdateDecision {
  if (busy) return 'wait'
  return sinceOpenMs < AUTO_APPLY_MS ? 'apply' : 'prompt'
}

// Урок, редактор и подтверждение могут перекрываться. Каждый снимает только свою блокировку.
const holds = new Set<symbol>()
const listeners = new Set<() => void>()

export function holdUpdates() {
  const id = Symbol()
  holds.add(id)
  listeners.forEach((l) => l())
  return () => {
    if (holds.delete(id)) listeners.forEach((l) => l())
  }
}

export function useUpdateBlock(active = true) {
  useLayoutEffect(() => active ? holdUpdates() : undefined, [active])
}

export function isUpdateBlocked(): boolean {
  return holds.size > 0
}

/** Сверяем адрес прямо перед действием, включая время загрузки экрана урока. */
export function canApplyUpdate(hash: string): boolean {
  return !isUpdateBlocked() && parseRoute(hash) !== 'lesson'
}

export function subscribeUpdateBlocked(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Готовая новая версия: Профиль показывает строку «Обновить», пока её не включили.
let applyPending: (() => void) | null = null
const pendingListeners = new Set<() => void>()

export function setPendingUpdate(apply: (() => void) | null): void {
  applyPending = apply
  pendingListeners.forEach((l) => l())
}

export function getPendingUpdate(): (() => void) | null {
  return applyPending
}

export function subscribePendingUpdate(listener: () => void): () => void {
  pendingListeners.add(listener)
  return () => pendingListeners.delete(listener)
}
