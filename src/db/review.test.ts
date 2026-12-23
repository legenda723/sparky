import 'fake-indexeddb/auto'
import { Rating, State } from 'ts-fsrs'
import { afterEach, describe, expect, it } from 'vitest'
import { saveLessonStep } from './lessonStep'
import { buildLesson, startLesson } from '../srs/lesson'
import { outcomes } from '../srs/scheduler'
import { addCards } from './cards'
import { SparkyDb } from './db'
import { createDeck } from './decks'
import { claimPlanScreen, finishLesson } from './game'
import { loadLessonInput, markIntroduced, saveAnswer, savePractice, undoAnswer } from './review'

let n = 0
const opened: SparkyDb[] = []
function freshDb(): SparkyDb {
  const d = new SparkyDb(`review-${++n}`)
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

async function setup() {
  const db = freshDb()
  const deck = await createDeck(db, { title: 'Еда', emoji: '🍎', color: 'green' })
  const cards = await addCards(db, deck.id, [
    { front: 'apple', back: 'яблоко' },
    { front: 'bread', back: 'хлеб' },
  ])
  return { db, cards }
}

describe('сохранение ответа', () => {
  it('слово, журнал и итоги дня — сразу', async () => {
    const { db, cards } = await setup()
    const before = cards[0]
    const o = outcomes(before, T, 0.9)[Rating.Good]
    await saveAnswer(db, { before, grade: Rating.Good, outcome: o, exerciseType: 'flip', durationMs: 3200 })

    const card = await db.cards.get(before.id)
    expect(card!.state).toBe(State.Learning)
    expect(card!.front).toBe('apple')
    const logs = await db.reviewLogs.toArray()
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ cardId: before.id, rating: Rating.Good, exerciseType: 'flip', durationMs: 3200 })
    expect(await db.days.get('2026-10-18')).toMatchObject({ reviews: 1, newLearned: 1, correct: 1, wrong: 0, msSpent: 3200 })
  })

  it('«Отменить оценку» возвращает слово, убирает запись журнала и итоги дня', async () => {
    const { db, cards } = await setup()
    const before = cards[0]
    // Первый ответ остаётся
    const first = outcomes(before, T, 0.9)[Rating.Good]
    await saveAnswer(db, { before, grade: Rating.Good, outcome: first, exerciseType: 'flip', durationMs: 1000 })
    const mid = (await db.cards.get(before.id))!
    const dayMid = await db.days.get('2026-10-18')
    // Второй — промах пальцем, отменяем
    const t2 = new Date(T.getTime() + 11 * 60_000)
    const miss = outcomes(mid, t2, 0.9)[Rating.Again]
    const undo = await saveAnswer(db, { before: mid, grade: Rating.Again, outcome: miss, exerciseType: 'flip', durationMs: 2000 })
    expect(await db.reviewLogs.count()).toBe(2)

    await undoAnswer(db, undo)
    expect(await db.cards.get(before.id)).toEqual(mid)
    const logs = await db.reviewLogs.toArray()
    expect(logs).toHaveLength(1)
    expect(logs[0].rating).toBe(Rating.Good)
    expect(await db.days.get('2026-10-18')).toEqual(dayMid)
  })

  it('XP за ответ — в итоги дня и в профиль; «Отменить» забирает его назад', async () => {
    const { db, cards } = await setup()
    const before = cards[0]
    const o = outcomes(before, T, 0.9)[Rating.Good]
    const undo = await saveAnswer(db, { before, grade: Rating.Good, outcome: o, exerciseType: 'choice-en-ru', durationMs: 1000, xp: 5 })
    expect((await db.days.get('2026-10-18'))!.xp).toBe(5)
    expect((await db.profile.get('me'))!.totalXp).toBe(5)
    await undoAnswer(db, undo)
    expect((await db.days.get('2026-10-18'))!.xp).toBe(0)
    expect((await db.profile.get('me'))!.totalXp).toBe(0)
  })

  it('тренировка и конец урока добавляют XP, журнал оценок не трогают', async () => {
    const { db } = await setup()
    await savePractice(db, T, 5, 20_000)
    await finishLesson(db, T, { xp: 15 })
    expect(await db.days.get('2026-10-18')).toMatchObject({ xp: 20, lessons: 1, reviews: 0, msSpent: 20_000 })
    expect((await db.profile.get('me'))!.totalXp).toBe(20)
    expect(await db.reviewLogs.count()).toBe(0)
  })

  it('знакомство отмечает слово и учитывается в лимите новых на сегодня', async () => {
    const { db, cards } = await setup()
    await markIntroduced(db, cards[0].id, T, 5000)
    expect((await db.cards.get(cards[0].id))!.introducedAt).toBe(T.getTime())
    const input = await loadLessonInput(db, T)
    expect(input.limits.newToday).toBe(1)
    // Первое слово ждёт оценки, второе — новое.
    const plan = buildLesson(input.cards, input.deckOrder, T, input.limits)
    expect(plan.newCount).toBe(1)
    expect(plan.tasks.map((t) => t.kind)).toEqual(['graded', 'intro', 'graded'])
    // Ночью в 01:30 — тот же день, завтра в 04:00 — счёт с нуля
    expect((await loadLessonInput(db, new Date('2026-10-19T01:30'))).limits.newToday).toBe(1)
    expect((await loadLessonInput(db, new Date('2026-10-19T04:00'))).limits.newToday).toBe(0)
  })

  it('знакомство → оценка → отмена: отметка знакомства не теряется, лимит новых работает', async () => {
    const { db, cards } = await setup()
    // Копия слова в памяти урока — без отметки знакомства (как в настоящем уроке).
    const inMemory = cards[0]
    await markIntroduced(db, inMemory.id, T, 1000)
    const o = outcomes(inMemory, T, 0.9)[Rating.Good]
    const undo = await saveAnswer(db, { before: inMemory, grade: Rating.Good, outcome: o, exerciseType: 'flip', durationMs: 1000 })
    expect((await db.cards.get(inMemory.id))!.introducedAt).toBe(T.getTime())
    expect((await loadLessonInput(db, T)).limits.newToday).toBe(1)
    await undoAnswer(db, undo)
    const back = (await db.cards.get(inMemory.id))!
    expect(back.introducedAt).toBe(T.getTime())
    expect(back.state).toBe(State.New)
  })

  it('оценка не затирает правку слова, сделанную во время урока', async () => {
    const { db, cards } = await setup()
    const inMemory = cards[0]
    await db.cards.update(inMemory.id, { back: 'яблоко (фрукт)' })
    const o = outcomes(inMemory, T, 0.9)[Rating.Good]
    await saveAnswer(db, { before: inMemory, grade: Rating.Good, outcome: o, exerciseType: 'flip', durationMs: 1000 })
    const saved = (await db.cards.get(inMemory.id))!
    expect(saved.back).toBe('яблоко (фрукт)')
    expect(saved.state).toBe(State.Learning)
  })

  it('сбой отметки плана отменяет весь итог, после повтора и перезапуска план показан один раз', async () => {
    const { db, cards: [before, other] } = await setup()
    await db.cards.update(other.id, { suspended: true })
    const outcome = outcomes(before, T, 0.9)[Rating.Easy]
    const next = startLesson({ tasks: [], newCount: 1, reviewCount: 0 })
    const save = () => saveLessonStep(db, T, next, () =>
      saveAnswer(db, { before, grade: Rating.Easy, outcome, exerciseType: 'flip', durationMs: 1200, xp: 2 }))
    let broken = true
    db.days.hook('updating', (changes) => {
      if ('planShown' in changes && broken) throw new Error('Сбой отметки плана')
    })
    await expect(save()).rejects.toThrow('Сбой отметки плана')
    expect(await db.reviewLogs.count()).toBe(0)
    expect(await db.days.count()).toBe(0)
    expect(await db.profile.count()).toBe(0)
    broken = false
    expect((await save()).finish?.plan?.done).toBe(true)
    db.close()
    await db.open()
    expect(await claimPlanScreen(db, T)).toBeNull()
    expect(await db.profile.get('me')).toMatchObject({ totalXp: 12, streak: 1 })
    expect(await db.days.get('2026-10-18')).toMatchObject({ lessons: 1, reviews: 1, planShown: true })
  })

  it('сбой в конце откатывает и ответ, и итог, повтор после открытия даёт одну запись', async () => {
    const { db, cards: [before] } = await setup()
    const outcome = outcomes(before, T, 0.9)[Rating.Easy]
    const next = startLesson({ tasks: [], newCount: 1, reviewCount: 0 })
    const save = () => saveLessonStep(db, T, next, () =>
      saveAnswer(db, { before, grade: Rating.Easy, outcome, exerciseType: 'flip', durationMs: 1200, xp: 2 }))
    let broken = true
    db.days.hook('updating', (changes) => {
      if ('lessons' in changes && broken) throw new Error('Сбой итога')
    })
    await expect(save()).rejects.toThrow('Сбой итога')
    db.close()
    await db.open()
    expect(await db.cards.get(before.id)).toEqual(before)
    expect(await db.reviewLogs.count()).toBe(0)
    expect(await db.days.count()).toBe(0)
    expect(await db.profile.count()).toBe(0)
    broken = false
    const saved = await save()
    expect(saved.finish?.result.streak?.counted).toBe(true)
    db.close()
    await db.open()
    expect(await db.reviewLogs.count()).toBe(1)
    expect(await db.cards.get(before.id)).toEqual(outcome.card)
    expect(await db.days.get('2026-10-18')).toMatchObject({ xp: 12, lessons: 1, reviews: 1 })
    expect(await db.profile.get('me')).toMatchObject({ totalXp: 12, streak: 1 })
  })

  it('повторная отмена не списывает XP второй раз', async () => {
    const { db, cards: [before] } = await setup()
    const outcome = outcomes(before, T, 0.9)[Rating.Good]
    const token = await saveAnswer(db, { before, grade: Rating.Good, outcome, exerciseType: 'flip', durationMs: 900, xp: 2 })
    await undoAnswer(db, token)
    await expect(undoAnswer(db, token)).rejects.toThrow()
    expect(await db.profile.get('me')).toMatchObject({ totalXp: 0 })
    expect(await db.days.get('2026-10-18')).toMatchObject({ xp: 0, reviews: 0 })
  })

  it('урок завершён — +1 урок к дню', async () => {
    const { db } = await setup()
    await finishLesson(db, T)
    expect((await db.days.get('2026-10-18'))!.lessons).toBe(1)
  })

  it('удалённые колоды и слова не попадают в урок', async () => {
    const { db, cards } = await setup()
    await db.cards.update(cards[1].id, { deletedAt: 1 })
    const input = await loadLessonInput(db, T)
    expect(input.cards.map((c) => c.front)).toEqual(['apple'])
  })
})
