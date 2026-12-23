import 'fake-indexeddb/auto'
import { Rating, State } from 'ts-fsrs'
import { afterEach, describe, expect, it } from 'vitest'
import { addCards } from './cards'
import { SparkyDb } from './db'
import { createDeck } from './decks'
import { loadPath } from './path'
import { DEFAULT_SETTINGS } from './types'
import { loadDeckStats } from '../words/deckStats'
import { nextShow } from '../srs/status'
import { loadLessonInput, markIntroduced, saveAnswer, undoAnswer } from './review'
import { buildLesson, isNewWordBonus, startLesson } from '../srs/lesson'
import { outcomes } from '../srs/scheduler'

let n = 0
const opened: SparkyDb[] = []
function freshDb(): SparkyDb {
  const d = new SparkyDb(`path-${++n}`)
  opened.push(d)
  return d
}
afterEach(async () => {
  for (const d of opened.splice(0)) {
    d.close()
    await d.delete()
  }
})

const T = new Date('2026-10-18T15:00')

describe('путь из базы', () => {
  it('после разморозки более раннего слова начатое доступно даже в другом узле', async () => {
    const db = freshDb()
    const deck = await createDeck(db, { title: 'Еда', emoji: '🍎', color: 'green' })
    const cards = await addCards(db, deck.id, Array.from({ length: 11 }, (_, i) => ({ front: `w${i}`, back: `с${i}` })))
    await db.cards.update(cards[0].id, { suspended: true })
    for (const c of cards.slice(1)) await markIntroduced(db, c.id, T, 100)
    for (const c of cards.slice(1, 10)) {
      await db.cards.update(c.id, { state: State.Review, due: new Date('2026-10-25T10:00') })
    }
    expect((await loadPath(db, T)).path.current?.index).toBe(1)
    await db.cards.update(cards[0].id, { suspended: false })
    const data = await loadPath(db, T)
    expect(data.path.current?.index).toBe(0)
    expect(data.resumeNode?.index).toBe(2)
    const input = await loadLessonInput(db, T)
    expect(buildLesson(input.cards, input.deckOrder, T, input.limits, {
      kind: 'node', cardIds: data.resumeNode!.cardIds,
    }).tasks).toEqual([{ kind: 'graded', cardId: cards[10].id }])
  })

  it('десятое знакомство без оценки можно закончить даже завтра, без нового списания', async () => {
    const db = freshDb()
    const deck = await createDeck(db, { title: 'Еда', emoji: '🍎', color: 'green' })
    const cards = await addCards(db, deck.id, Array.from({ length: 20 }, (_, i) => ({ front: `w${i}`, back: `с${i}` })))
    for (const c of cards.slice(0, 10)) await markIntroduced(db, c.id, T, 1000)
    await db.cards.bulkUpdate(cards.slice(0, 9).map((c) => ({
      key: c.id, changes: { state: State.Review, due: new Date('2026-10-25T10:00') },
    })))
    const id = cards[9].id
    const tomorrow = new Date('2026-10-19T04:00')
    for (const at of [T, tomorrow]) {
      const { path, today, plan } = await loadPath(db, at)
      expect(plan).toMatchObject({ done: false, freshLeft: 10 })
      expect(today.newAvailable).toBe(at === T ? 1 : 11)
      const { cards, deckOrder, limits } = await loadLessonInput(db, at)
      const lesson = buildLesson(cards, deckOrder, at, limits, { kind: 'node', cardIds: path.current!.cardIds })
      expect(lesson.tasks).toEqual([{ kind: 'graded', cardId: id }])
      expect(lesson.newCount).toBe(0)
      expect(isNewWordBonus(startLesson(lesson), id)).toBe(true)
    }
    const before = (await db.cards.get(id))!
    const undo = await saveAnswer(db, { before, grade: Rating.Easy, outcome: outcomes(before, tomorrow, 0.9)[Rating.Easy],
      exerciseType: 'flip', durationMs: 1000 })
    expect((await loadLessonInput(db, tomorrow)).limits.newToday).toBe(0)
    expect((await loadPath(db, tomorrow)).today.newAvailable).toBe(10)
    expect((await db.cards.get(id))!.introducedAt).toBe(+T)
    await undoAnswer(db, undo)
    expect((await loadPath(db, tomorrow)).today.resumedIds).toEqual([id])
  })

  it('в 04:00 обычные повторы доступны везде, короткие шаги ждут срока, лимит общий на все колоды', async () => {
    const db = freshDb()
    const deck = await createDeck(db, { title: 'Еда', emoji: '🍎', color: 'green' })
    const other = await createDeck(db, { title: 'Ещё', emoji: '🍎', color: 'green' })
    const [a, b] = await addCards(db, deck.id, [{ front: 'tea', back: 'чай' }, { front: 'egg', back: 'яйцо' }])
    const [c] = await addCards(db, other.id, [{ front: 'milk', back: 'молоко' }])
    const time = (hhmm: string) => new Date('2026-10-18T' + hhmm)
    const review = { state: State.Review, stability: 3, reps: 1, due: time('18:00'), last_review: new Date('2026-10-16T14:00') }
    await db.cards.bulkPut([{ ...a, ...review }, { ...b, ...review, state: State.Learning, due: time('09:10') }, { ...c, ...review }])
    for (const [hhmm, count] of [['03:59', 0], ['04:00', 2], ['09:00', 2], ['09:10', 3]] as const) {
      const at = time(hhmm)
      const stats = await loadDeckStats(db, at)
      expect([...stats.values()].reduce((n, s) => n + s.due, 0)).toBe(count)
      expect((await loadPath(db, at)).today.dueNow).toBe(count)
      const { cards, deckOrder, limits } = await loadLessonInput(db, at)
      expect(buildLesson(cards, deckOrder, at, limits, { kind: 'review' }).reviewCount).toBe(count)
    }
    expect(nextShow({ ...a, ...review }, time('09:00'))).toBe('Сегодня')
    expect(nextShow({ ...b, state: State.Relearning, due: time('09:10') }, time('09:00'))).toBe('09:10')
    await db.settings.put({ ...DEFAULT_SETTINGS, reviewLimit: 1 })
    const stats = await loadDeckStats(db, time('09:00'))
    expect([...stats.values()].reduce((n, s) => n + s.due, 0)).toBe(1)
    expect((await loadPath(db, time('09:00'))).today.dueNow).toBe(1)
  })

  it('одна змейка из всех колод по порядку добавления, текущий, место следующего урока', async () => {
    const db = freshDb()
    const food = await createDeck(db, { title: 'Еда', emoji: '🍎', color: 'green' })
    const verbs = await createDeck(db, { title: 'Глаголы', emoji: '🏃', color: 'blue' })
    const cards = await addCards(db, food.id, Array.from({ length: 5 }, (_, i) => ({ front: `w${i}`, back: `с${i}` })), 1000)
    const run = await addCards(db, verbs.id, [{ front: 'run', back: 'бегать' }], 2000)
    const more = await addCards(db, food.id, [{ front: 'tea', back: 'чай' }], 3000)
    for (const c of cards) {
      await db.cards.update(c.id, { state: State.Review, stability: 3, due: new Date('2026-10-25T10:00'), last_review: new Date('2026-10-17T10:00') })
    }
    const data = await loadPath(db, T)
    expect(data.path.current?.key).toBe('n:1')
    // Второй узел — слова в порядке добавления, из разных колод.
    expect(data.path.current?.cardIds).toEqual([run[0].id, more[0].id])
    expect(data.today).toMatchObject({ due: 0, dueNow: 0, newAvailable: 2 })
    // Места — только уроки и место следующего урока (разделов и сундуков нет).
    expect(data.path.items.map((x) => x.kind)).toEqual(['node', 'node', 'ghost'])
  })
})
