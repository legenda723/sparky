import type { SparkyDb } from '../db/db'
import type { Card, Id } from '../db/types'
import { loadStudyData, type LessonInput } from '../db/review'
import { now } from '../srs/clock'
import { nextDayStart } from '../srs/day'
import { reviewIds } from '../srs/lesson'
import { cardStatus, isDue } from '../srs/status'

export interface DeckStats {
  total: number
  mastered: number
  due: number
  nextStep?: number
}

export function statsByDeck(cards: Card[], at: Date, input: LessonInput): Map<Id, DeckStats> {
  const tomorrow = nextDayStart(at)
  const allowed = input.limits.reviewLimit > 0 ? reviewIds(input.cards, input.deckOrder, at, input.limits) : null
  const map = new Map<Id, DeckStats>()
  for (const c of cards) {
    if (c.deletedAt !== undefined) continue
    const s = map.get(c.deckId) ?? { total: 0, mastered: 0, due: 0 }
    s.total++
    const status = cardStatus(c)
    if (status === 'mastered') s.mastered++
    if (status === 'learning' && !c.suspended && c.due > at && input.deckOrder.has(c.deckId)) {
      s.nextStep = Math.min(s.nextStep ?? Infinity, +c.due)
    }
    if (input.deckOrder.has(c.deckId) && (allowed ? allowed.has(c.id) : isDue(c, at, tomorrow))) s.due++
    map.set(c.deckId, s)
  }
  return map
}

export async function loadDeckStats(db: SparkyDb, at = now()): Promise<Map<Id, DeckStats>> {
  const { allCards, input } = await loadStudyData(db, at)
  return statsByDeck(allCards, at, input)
}
