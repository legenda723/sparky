import type { BackupFile } from './schema'

export class BackupError extends Error {}

function damaged(reason: string): never {
  throw new BackupError(`Копия повреждена — ${reason}. Данные на телефоне не изменились.`)
}

function unique<T>(values: T[]): Set<T> {
  const keys = new Set(values)
  if (keys.size !== values.length) damaged('есть повторяющиеся записи')
  return keys
}

/** Удалённые слова и колоды остаются в таблицах. Отсутствие самой записи — ошибка. */
export function inspectTables(t: BackupFile['tables']) {
  const decks = unique(t.decks.map((d) => d.id))
  const cards = unique(t.cards.map((c) => c.id))
  unique(t.days.map((d) => d.dayKey))
  unique(t.quests.map((q) => q.dayKey))
  unique(t.reviewLogs.flatMap((r) => r.id === undefined ? [] : [r.id]))
  unique(t.media.map((m) => m.id))
  const reviews = new Map<string, number>()
  for (const log of t.reviewLogs) {
    if (!cards.has(log.cardId)) damaged('в журнале есть оценка неизвестного слова')
    reviews.set(log.cardId, (reviews.get(log.cardId) ?? 0) + 1)
  }
  // В старых копиях встречаются дни без счётчика повторений, но не наоборот.
  if (t.days.reduce((n, d) => n + d.reviews, 0) > t.reviewLogs.length) damaged('не хватает оценок в журнале')
  if (t.reviewLogs.length && !t.days.length) damaged('нет итогов дня')
  if (!t.profile && t.days.some((d) => d.xp > 0)) damaged('нет профиля с очками')
  for (const day of t.days) {
    if (day.correct + day.wrong !== day.reviews || day.perfectLessons > day.lessons || day.newLearned > day.reviews) {
      damaged('не сходятся итоги дня')
    }
  }
  for (const day of t.quests) {
    unique(day.quests.map((q) => q.kind))
    if (day.quests.some((q) => q.progress > q.target || q.done !== (q.progress === q.target))) {
      damaged('не сходится прогресс заданий')
    }
  }

  const media = new Map(t.media.map((m) => [m.id, m.kind]))
  for (const m of t.media) {
    if (!m.mime.toLowerCase().startsWith(m.kind + '/')) damaged('неверный тип файла')
  }
  const attached = new Set<string>()
  const missing = { image: new Set<string>(), audio: new Set<string>() }
  function check(id: string | undefined, kind: 'image' | 'audio') {
    if (id === undefined) return
    const actual = media.get(id)
    if (actual === kind) {
      // При замене вложения прежний файл удаляется. У него должен быть один владелец.
      if (attached.has(id)) damaged('один файл привязан к нескольким записям')
      attached.add(id)
      return
    }
    if (actual || missing[kind === 'image' ? 'audio' : 'image'].has(id)) damaged('перепутаны фото и записи')
    missing[kind].add(id)
  }
  for (const c of t.cards) {
    if (!decks.has(c.deckId)) damaged('для слова нет колоды')
    // В минимальном старом формате есть только часть истории.
    const logged = reviews.get(c.id) ?? 0
    if (logged > c.reps || (c.reps > 0 && !logged)) damaged('история оценок не совпадает со словами')
    check(c.imageId, 'image')
    check(c.audioId, 'audio')
  }
  check(t.profile?.avatarId, 'image')
  return missing
}

/** Только по отдельному согласию. Не меняем ни исходный файл, ни данные на телефоне. */
export function tablesForRestore(file: BackupFile, allowMissing: boolean) {
  const t = file.tables
  const missing = inspectTables(t)
  if (!missing.image.size && !missing.audio.size) return t
  if (!allowMissing) throw new BackupError('Для восстановления без части файлов нужно подтверждение')
  const profile = t.profile && { ...t.profile }
  if (profile?.avatarId && missing.image.has(profile.avatarId)) delete profile.avatarId
  const cards = t.cards.map((card) => {
    const c = { ...card }
    if (c.imageId && missing.image.has(c.imageId)) delete c.imageId
    if (c.audioId && missing.audio.has(c.audioId)) delete c.audioId
    return c
  })
  return { ...t, cards, profile }
}
