import { isPerfect, lessonXp, trainingLessonXp } from '../game/xp'
import { isFinished, isTraining, type LessonState } from '../srs/lesson'
import { dayTables } from './day'
import type { SparkyDb } from './db'
import { claimPlanScreen, finishLesson, planStatus } from './game'

/** Последний ответ и награды записываются вместе. Повтор после сбоя безопасен:
 * вложенные транзакции Dexie откатываются вместе с внешней. */
export async function saveLessonStep<T>(db: SparkyDb, at: Date, next: LessonState, write: () => Promise<T>) {
  if (!isFinished(next)) return { value: await write(), finish: null }
  return db.transaction('rw', [db.decks, db.cards, db.reviewLogs, ...dayTables(db)], async () => {
    const value = await write()
    const training = isTraining(next)
    const result = await finishLesson(
      db,
      at,
      training
        ? { xp: trainingLessonXp(next.checkedWrong, next.checked), countsStreak: (await planStatus(db, at)).done, training: true }
        : { xp: lessonXp(next.checkedWrong, next.checked), perfect: isPerfect(next.checkedWrong, next.checked) },
    )
    const plan = training ? null : await claimPlanScreen(db, at)
    return { value, finish: { result, plan } }
  })
}
