import { describe, expect, it } from 'vitest'
import { AUTO_APPLY_MS, canApplyUpdate, decideUpdate, holdUpdates, subscribeUpdateBlocked } from './updates'

describe('decideUpdate', () => {
  it('сразу после открытия включает новую версию сама', () => {
    expect(decideUpdate(0, false)).toBe('apply')
    expect(decideUpdate(AUTO_APPLY_MS - 1, false)).toBe('apply')
  })

  it('во время работы — только по кнопке', () => {
    expect(decideUpdate(AUTO_APPLY_MS, false)).toBe('prompt')
    expect(decideUpdate(5 * 60_000, false)).toBe('prompt')
  })

  it('посреди урока — никогда, даже сразу после открытия', () => {
    expect(decideUpdate(0, true)).toBe('wait')
    expect(decideUpdate(5 * 60_000, true)).toBe('wait')
  })
})

describe('отложенное обновление', () => {
  it('кнопка, показанная до загрузки урока, учитывает актуальный адрес', () => {
    for (const hash of ['#/lesson/review', '#/lesson/node/0', '#/lesson/training?run=1']) {
      expect(canApplyUpdate(hash)).toBe(false)
    }
    expect(canApplyUpdate('#/path')).toBe(true)
  })

  it('закрытие подтверждения не снимает защиту редактора, повторное закрытие безопасно', () => {
    const allowed: boolean[] = []
    const unsubscribe = subscribeUpdateBlocked(() => allowed.push(canApplyUpdate('#/words')))
    const closeEditor = holdUpdates()
    const closeDialog = holdUpdates()
    closeDialog()
    closeDialog()
    closeEditor()
    unsubscribe()
    expect(allowed).toEqual([false, false, false, true])
  })
})
