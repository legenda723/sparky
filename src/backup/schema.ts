// Схема файла бэкапа (SPEC → 8.3). Проверяет файл перед восстановлением.
//
// Старые файлы должны открываться во всех будущих версиях (CLAUDE.md → «Данные — святое»):
// - новое поле в базе → здесь значение по умолчанию (.default), чтобы файл без него проходил проверку;
// - поменялось устройство файла → BACKUP_FORMAT + 1 и шаг перевода в MIGRATIONS (backup.ts);
// - образцы старых файлов в fixtures/ не правим, тест их восстановления всегда зелёный.
// Объекты «свободные» (looseObject): поле, которое забыли сюда вписать, всё равно не потеряется.
import { z } from 'zod'
import { emptyDay } from '../db/day'
import { DEFAULT_PROFILE, DEFAULT_SETTINGS } from '../db/types'

/** Номер формата файла. Меняется только вместе с шагом перевода со старого номера. */
export const BACKUP_FORMAT = 1
export const BACKUP_APP = 'sparky'

const date = z.union([z.date(), z.iso.date(), z.iso.datetime({ offset: true }), z.number()]).pipe(z.coerce.date())
const ms = z.number().int().min(-8640000000000000).max(8640000000000000)
const count = z.number().int().nonnegative()
const nonblank = z.string().refine((value) => value.trim().length > 0)
const day0 = emptyDay('')
const S = DEFAULT_SETTINGS
const P = DEFAULT_PROFILE

const deck = z.looseObject({
  id: nonblank,
  title: nonblank,
  emoji: z.string().default('📚'),
  color: z.enum(['green', 'blue', 'orange', 'purple', 'pink', 'teal']).catch('green'),
  order: z.number().default(0),
  createdAt: ms.default(0),
  archived: z.boolean().default(false),
  deletedAt: ms.optional(),
})

const card = z
  .looseObject({
    id: nonblank,
    deckId: nonblank,
    order: z.number().default(0),
    front: nonblank,
    back: nonblank,
    transcription: z.string().optional(),
    example: z.string().optional(),
    exampleTranslation: z.string().optional(),
    note: z.string().optional(),
    imageId: nonblank.optional(),
    audioId: nonblank.optional(),
    createdAt: ms.default(0),
    updatedAt: ms.default(0),
    suspended: z.boolean().default(false),
    deletedAt: ms.optional(),
    introducedAt: ms.optional(),
    // Поля FSRS: нет — значит слово ещё новое.
    due: date.optional(),
    stability: z.number().nonnegative().default(0),
    difficulty: z.number().nonnegative().default(0),
    elapsed_days: z.number().default(0),
    scheduled_days: count.default(0),
    learning_steps: count.default(0),
    reps: count.default(0),
    lapses: count.default(0),
    state: z.number().int().min(0).max(3).default(0),
    last_review: date.optional(),
  })
  .refine((c) => c.state === 0 ? c.reps === 0 : c.due !== undefined && c.reps > 0 && c.stability > 0)
  .transform((c) => ({ ...c, due: c.due ?? new Date(c.createdAt) }))

const media = z.looseObject({
  id: nonblank,
  kind: z.enum(['image', 'audio']),
  mime: z.string(),
  /** Содержимое фото или записи в base64. */
  data: z.base64().min(1),
  width: z.number().optional(),
  height: z.number().optional(),
  durationMs: count.optional(),
  createdAt: ms.default(0),
})

const reviewLog = z.looseObject({
  id: z.number().int().positive().optional(),
  cardId: nonblank,
  rating: z.number().int().min(1).max(4),
  state: count.max(3),
  due: date,
  stability: z.number().nonnegative(),
  difficulty: z.number().nonnegative(),
  elapsed_days: z.number().default(0),
  review: date,
  exerciseType: z.string().default('flip'),
  durationMs: count.default(0),
})

const dayRecord = z.looseObject({
  dayKey: z.iso.date(),
  xp: count.default(day0.xp),
  lessons: count.default(day0.lessons),
  reviews: count.default(day0.reviews),
  newLearned: count.default(day0.newLearned),
  correct: count.default(day0.correct),
  wrong: count.default(day0.wrong),
  msSpent: count.default(day0.msSpent),
  goalMet: z.boolean().default(day0.goalMet),
  freezeUsed: z.boolean().default(day0.freezeUsed),
  // Этап 8: в старых файлах этих полей нет.
  bestCombo: count.default(0),
  perfectLessons: count.default(0),
  streakDay: z.boolean().default(false),
  extraNew: count.default(0),
  planShown: z.boolean().default(false),
})

const profile = z.looseObject({
  id: z.literal('me').default('me'),
  totalXp: count,
  level: count.min(1).default(P.level),
  gems: z.number().default(P.gems),
  streak: count.default(P.streak),
  bestStreak: count.default(P.bestStreak),
  lastStreakDay: z.iso.date().optional(),
  freezes: count.max(2).default(P.freezes),
  mascotItems: z.array(z.string()).default([]),
  unlockedThemes: z.array(z.string()).default([]),
  achievements: z.array(z.string()).default([]),
  chestsClaimed: z.array(z.string()).default([]),
  lastBackupAt: ms.optional(),
  backupNudgeAt: ms.optional(),
  // База версии 2: в старых файлах имени и фото нет.
  name: z.string().default(P.name),
  avatarId: nonblank.optional(),
})

const questDay = z.looseObject({
  dayKey: z.iso.date(),
  quests: z
    .array(z.looseObject({ kind: z.enum(['xp', 'combo', 'reviews', 'perfect', 'newWords', 'lessons', 'minutes']), target: count.min(1), progress: count.default(0), done: z.boolean().default(false) }))
    .default([]),
  chestClaimed: z.boolean().default(false),
})

const settings = z.looseObject({
  id: z.literal('me').default('me'),
  theme: z.enum(['system', 'light', 'dark']).catch(S.theme),
  sound: z.boolean().default(S.sound),
  haptics: z.boolean().default(S.haptics),
  dailyGoalXp: z.number().default(S.dailyGoalXp),
  newPerDay: count.default(S.newPerDay),
  lessonSize: count.min(1).default(S.lessonSize),
  reviewLimit: count.default(S.reviewLimit),
  retention: z.number().min(0.7).max(0.99).catch(S.retention),
  voiceURI: z.string().optional(),
  speechRate: z.number().default(S.speechRate),
  autoSpeak: z.boolean().default(S.autoSpeak),
})

export const backupSchema = z.looseObject({
  app: z.literal(BACKUP_APP),
  format: z.literal(BACKUP_FORMAT),
  exportedAt: date,
  tables: z.looseObject({
    // Колоды, слова, журнал и дни есть в любом настоящем файле (пусть и пустыми списками): без них это не бэкап,
    // и «Заменить всё» стёрло бы телефон. Таблицы, которые появятся позже, — с .default([]).
    decks: z.array(deck),
    cards: z.array(card),
    media: z.array(media).default([]),
    reviewLogs: z.array(reviewLog),
    days: z.array(dayRecord),
    profile: profile.nullable().default(null),
    quests: z.array(questDay).default([]),
    settings: settings.nullable().default(null),
  }),
})

export type BackupFile = z.output<typeof backupSchema>
