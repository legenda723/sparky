import 'fake-indexeddb/auto'
import { Rating, State } from 'ts-fsrs'
import { afterEach, describe, expect, it } from 'vitest'
import { nodeCardIds } from '../game/path'
import { afterPractice, buildLesson, startLesson } from '../srs/lesson'
import { saveLessonStep } from './lessonStep'
import { outcomes } from '../srs/scheduler'
import { addCards } from './cards'
import { SparkyDb } from './db'
import { createDeck } from './decks'
import { addExtraNew, claimPlanScreen, ensureQuests, finishLesson, loadProfileGame, moreNewWords, planStatus, settleDay } from './game'
import { loadLessonInput, saveAnswer, savePractice, undoAnswer } from './review'
import { DEFAULT_PROFILE } from './types'

let n = 0
const opened: SparkyDb[] = []
function freshDb(): SparkyDb {
  const d = new SparkyDb(`game-${++n}`)
  opened.push(d)
  return d
}
afterEach(async () => {
  for (const d of opened.splice(0)) {
    d.close()
    await d.delete()
  }
})

const T = new Date('2026-10-25T15:00')

async function setup(words = 8) {
  const db = freshDb()
  const deck = await createDeck(db, { title: 'Еда', emoji: '🍎', color: 'green' })
  const cards = await addCards(db, deck.id, Array.from({ length: words }, (_, i) => ({ front: `w${i}`, back: `с${i}` })))
  return { db, cards }
}

describe('задания дня в базе', () => {
  it('для трёх слов без вариантов не выдаёт серию или идеальный урок, при пополнении сохраняет цели', async () => {
    const { db, cards } = await setup(3)
    const small = await ensureQuests(db, T)
    expect(small.map((q) => q.kind).sort()).toEqual(['minutes', 'newWords'])
    await addCards(db, cards[0].deckId, [{ front: 'new', back: 'новое' }])
    const filled = await ensureQuests(db, T)
    expect(filled).toHaveLength(3)
    expect(filled.slice(0, 2)).toEqual(small)
  })

  it.each([4, 10])('после добавления слов дополняет задания без потери %i минут, наград и дублей', async (minutes) => {
    const db = freshDb()
    expect(await ensureQuests(db, T)).toEqual([{ kind: 'minutes', target: 10, progress: 0, done: false }])
    await savePractice(db, T, 7, minutes * 60_000)
    const profile = await db.profile.get('me')
    const deck = await createDeck(db, { title: 'Еда', emoji: '🍎', color: 'green' })
    await addCards(db, deck.id, Array.from({ length: 15 }, (_, i) => ({ front: `w${i}`, back: `с${i}` })))
    const [a, b] = await Promise.all([ensureQuests(db, T), ensureQuests(db, T)])
    expect(a).toEqual(b)
    expect(a[0]).toEqual({ kind: 'minutes', target: 10, progress: minutes, done: minutes === 10 })
    expect(a).toHaveLength(3)
    expect(new Set(a.map((q) => q.kind)).size).toBe(3)
    expect(await ensureQuests(db, T)).toEqual(a)
    expect(await db.profile.get('me')).toEqual(profile)
  })

  it('выбираются один раз за день; ответ двигает прогресс в той же записи, отмена — назад', async () => {
    const { db, cards } = await setup()
    const q1 = await ensureQuests(db, T)
    expect(q1).toHaveLength(3)
    expect(await ensureQuests(db, T)).toEqual(q1)
    expect(q1.map((q) => q.kind)).not.toContain('xp')
    // Подменим задания на известные (как в записи до 2026-10-27 — со старым «Набери XP»).
    await db.quests.put({
      dayKey: '2026-10-25',
      chestClaimed: false,
      quests: [
        { kind: 'xp', target: 4, progress: 0, done: false },
        { kind: 'combo', target: 5, progress: 0, done: false },
        { kind: 'reviews', target: 5, progress: 0, done: false },
      ],
    })
    const filled = await ensureQuests(db, T)
    expect(filled.map((q) => q.kind).slice(0, 2)).toEqual(['combo', 'reviews'])
    expect(filled).toHaveLength(3)
    const c = cards[0]
    const o = outcomes(c, T, 0.9)[Rating.Good]
    const token = await saveAnswer(db, { before: c, grade: Rating.Good, outcome: o, exerciseType: 'choice-en-ru', durationMs: 1000, xp: 60, combo: 3 })
    let q = (await db.quests.get('2026-10-25'))!.quests
    // Старое «Набери XP» в записи остаётся как было — его не двигают и не празднуют.
    expect(q.slice(0, 3).map((x) => [x.progress, x.done])).toEqual([
      [0, false],
      [3, false],
      [1, false],
    ])
    // Дневной цели нет: отметка «цель выполнена» не ставится.
    expect((await db.days.get('2026-10-25'))!.goalMet).toBe(false)
    await undoAnswer(db, token)
    q = (await db.quests.get('2026-10-25'))!.quests
    expect(q.map((x) => x.progress)).toEqual([0, 0, 0, 0])
    expect((await db.days.get('2026-10-25'))!.bestCombo).toBe(0)
  })
})

describe('конец урока', () => {
  it.each([true, false])('тренировка не меняет расписание, стрик зависит от выполнения плана (%s)', async (done) => {
    const { db, cards } = await setup(done ? 1 : 2)
    await db.cards.update(cards[0].id, { state: State.Review, stability: 4, due: new Date('2026-11-01T08:00') })
    const before = await db.cards.toArray()
    const input = await loadLessonInput(db, T)
    const plan = buildLesson(before, input.deckOrder, T, input.limits, { kind: 'training', rng: () => 0 })
    const state = afterPractice(startLesson(plan), 1, true, true)
    const { finish } = await saveLessonStep(db, T, state, () => savePractice(db, T, 1, 1000, 1))
    expect(finish?.plan).toBeNull()
    expect(await db.days.get('2026-10-25')).toMatchObject({ streakDay: done, xp: 8, lessons: 0, reviews: 0 })
    expect(await db.reviewLogs.count()).toBe(0)
    expect(await db.cards.toArray()).toEqual(before)
  })

  it('первый урок за день засчитывает стрик, второй — нет; уроки без ошибок копятся', async () => {
    const { db } = await setup()
    const a = await finishLesson(db, T, { xp: 15, perfect: true })
    expect(a.streak?.counted).toBe(true)
    expect(a.streak?.state.streak).toBe(1)
    const b = await finishLesson(db, new Date('2026-10-26T01:30'), { xp: 10 })
    expect(b.streak?.counted).toBe(false)
    const day = await db.days.get('2026-10-25')
    expect(day).toMatchObject({ lessons: 2, perfectLessons: 1, streakDay: true, xp: 25 })
    expect(await db.profile.get('me')).toMatchObject({ streak: 1, lastStreakDay: '2026-10-25', totalXp: 25 })
  })

  it('новый уровень и достижения — раз и навсегда', async () => {
    const { db, cards } = await setup()
    await db.cards.update(cards[0].id, { state: State.Review, stability: 3 })
    await db.profile.put({ ...DEFAULT_PROFILE, totalXp: 120 })
    const r = await finishLesson(db, T, { xp: 10 })
    expect([r.levelBefore, r.levelAfter]).toEqual([1, 2])
    expect(r.achievements.map((x) => x.id)).toEqual(['first-word', 'first-lesson'])
    const again = await finishLesson(db, T, { xp: 10 })
    expect([again.levelBefore, again.levelAfter]).toEqual([2, 2])
    expect(again.achievements).toEqual([])
    expect((await db.profile.get('me'))!.achievements).toEqual(['first-word', 'first-lesson'])
  })

  it('тренировка, которая день не засчитывает, стрик не трогает', async () => {
    const { db } = await setup()
    const r = await finishLesson(db, T, { xp: 5, countsStreak: false, training: true })
    expect(r.streak).toBeUndefined()
    expect((await db.profile.get('me'))?.streak ?? 0).toBe(0)
    // Тренировка — не урок: в счёт уроков не идёт, XP — идёт.
    expect(await db.days.get('2026-10-25')).toMatchObject({ lessons: 0, xp: 5 })
    expect(r.achievements.map((a) => a.id)).not.toContain('first-lesson')
  })
})

describe('стрик при открытии', () => {
  it('пропущенный день закрывает заморозка — отметка в итогах дня', async () => {
    const db = freshDb()
    await db.profile.put({ ...DEFAULT_PROFILE, streak: 8, bestStreak: 8, lastStreakDay: '2026-10-23', freezes: 1 })
    expect(await settleDay(db, T)).toEqual({ frozen: ['2026-10-24'], lost: false })
    expect(await db.profile.get('me')).toMatchObject({ streak: 8, freezes: 0, lastStreakDay: '2026-10-24' })
    expect((await db.days.get('2026-10-24'))!.freezeUsed).toBe(true)
    // Повторное открытие в тот же день ничего не тратит.
    expect(await settleDay(db, T)).toEqual({ frozen: [], lost: false })
  })

  it('без заморозок стрик сгорает', async () => {
    const db = freshDb()
    await db.profile.put({ ...DEFAULT_PROFILE, streak: 8, bestStreak: 8, lastStreakDay: '2026-10-22', freezes: 1 })
    expect(await settleDay(db, T)).toEqual({ frozen: [], lost: true })
    expect(await db.profile.get('me')).toMatchObject({ streak: 0, bestStreak: 8, freezes: 1 })
  })

  it('первое открытие после обновления — стрик по прошлым урокам', async () => {
    const db = freshDb()
    for (const key of ['2026-10-22', '2026-10-23', '2026-10-24']) {
      await db.days.put({ dayKey: key, xp: 20, lessons: 1, reviews: 5, newLearned: 0, correct: 5, wrong: 0, msSpent: 60_000, goalMet: false, freezeUsed: false })
    }
    await settleDay(db, T)
    expect(await db.profile.get('me')).toMatchObject({ streak: 3, bestStreak: 3, lastStreakDay: '2026-10-24' })
    expect((await db.days.get('2026-10-22'))!.streakDay).toBe(true)
    const r = await finishLesson(db, T, { xp: 10 })
    expect(r.streak?.state.streak).toBe(4)
  })

  it('первый урок после обновления раньше открытия «Пути» — стрик тоже по прошлым урокам', async () => {
    const db = freshDb()
    for (const key of ['2026-10-23', '2026-10-24']) {
      await db.days.put({ dayKey: key, xp: 20, lessons: 1, reviews: 5, newLearned: 0, correct: 5, wrong: 0, msSpent: 60_000, goalMet: false, freezeUsed: false })
    }
    const r = await finishLesson(db, T, { xp: 10 })
    expect(r.streak).toMatchObject({ counted: true, state: { streak: 3, lastStreakDay: '2026-10-25' } })
  })

  it('прошлый стрик давно сгорел — пересчёт по истории один раз, профиль больше не переписывается', async () => {
    const db = freshDb()
    await db.days.put({ dayKey: '2026-10-20', xp: 20, lessons: 1, reviews: 5, newLearned: 0, correct: 5, wrong: 0, msSpent: 60_000, goalMet: false, freezeUsed: false })
    await settleDay(db, T)
    const p = await db.profile.get('me')
    expect(p).toMatchObject({ streak: 0, bestStreak: 1, lastStreakDay: '2026-10-20' })
    await db.profile.put({ ...p!, bestStreak: 5 })
    await settleDay(db, T)
    expect((await db.profile.get('me'))!.bestStreak).toBe(5)
    expect((await finishLesson(db, T, { xp: 10 })).streak?.state.streak).toBe(1)
  })
})

describe('«Выучить ещё 5 новых слов»', () => {
  it('два быстрых нажатия на экране плана открывают один набор и повышают лимит только на 5', async () => {
    const { db, cards } = await setup(20)
    for (const c of cards.slice(0, 10)) {
      await db.cards.update(c.id, { state: State.Review, due: new Date('2026-10-30T10:00'), introducedAt: +T })
    }
    await claimPlanScreen(db, T)
    const targets = await Promise.all([moreNewWords(db, T), moreNewWords(db, T)])
    expect(targets).toEqual([{ kind: 'node', index: 2 }, { kind: 'node', index: 2 }])
    expect((await loadLessonInput(db, T)).limits.newPerDay).toBe(15)
  })

  it('поднимает лимит новых только на сегодня', async () => {
    const { db } = await setup()
    expect((await loadLessonInput(db, T)).limits.newPerDay).toBe(10)
    await addExtraNew(db, T)
    expect((await loadLessonInput(db, T)).limits.newPerDay).toBe(15)
    expect((await loadLessonInput(db, new Date('2026-10-26T15:00'))).limits.newPerDay).toBe(10)
  })
})

describe('«План на сегодня выполнен» (6.5)', () => {
  it('выполнен, когда повторять нечего и новые на сегодня кончились; экран — раз в день', async () => {
    const { db, cards } = await setup(12)
    expect((await planStatus(db, T)).done).toBe(false)
    // Сегодня уже познакомились с 10 словами (лимит), остальные новые ждут.
    for (const c of cards.slice(0, 10)) {
      await db.cards.update(c.id, { state: State.Review, stability: 5, due: new Date('2026-10-30T10:00'), introducedAt: T.getTime() - 1000 })
    }
    const st = await planStatus(db, T)
    expect(st).toMatchObject({ done: true, freshLeft: 2, known: 10 })
    expect(st.extraEstimate).toBeGreaterThan(0)
    expect(await claimPlanScreen(db, T)).not.toBeNull()
    expect(await claimPlanScreen(db, T)).toBeNull()
  })

  it('«Ещё 5 новых слов» поднимает лимит и ведёт в урок текущего узла', async () => {
    const { db, cards } = await setup(12)
    for (const c of cards.slice(0, 10)) {
      await db.cards.update(c.id, { state: State.Review, stability: 5, due: new Date('2026-10-30T10:00'), introducedAt: T.getTime() - 1000 })
    }
    const target = await moreNewWords(db, T)
    expect(target).toEqual({ kind: 'node', index: 2 })
    expect((await planStatus(db, T)).done).toBe(false)
    // Урок, который откроется, — ровно новые слова этого узла пути.
    const input = await loadLessonInput(db, T)
    const ids = nodeCardIds(input.cards, 2)
    expect(ids).toEqual([cards[10].id, cards[11].id])
    const plan = buildLesson(input.cards, input.deckOrder, T, input.limits, { kind: 'node', cardIds: ids })
    expect(plan.tasks.filter((t) => t.kind === 'intro').map((t) => t.cardId)).toEqual(ids)
  })
})

describe('«Профиль»', () => {
  it('«знаю слов» — слова в состояниях «знаю» и «освоены», без учащихся, новых и удалённых', async () => {
    const { db, cards } = await setup(6)
    await db.cards.update(cards[0].id, { state: State.Review, stability: 3 })
    await db.cards.update(cards[1].id, { state: State.Review, stability: 30 })
    await db.cards.update(cards[2].id, { state: State.Learning })
    await db.cards.update(cards[3].id, { state: State.Review, stability: 5, deletedAt: 1 })
    await db.profile.put({ ...DEFAULT_PROFILE, name: 'Сама' })
    expect(await loadProfileGame(db, T)).toMatchObject({ knownWords: 2, name: 'Сама', avatar: undefined })
  })
})

