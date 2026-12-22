// Ход урока на экране: очередь заданий, сохранение каждого ответа сразу, плашка ответа и «Отменить оценку».
import { useEffect, useRef, useState } from 'react'
import { State } from 'ts-fsrs'
import { navigate, parseLessonTarget } from '../app/routes'
import { setUpdateBlocked } from '../app/updates'
import { db } from '../db/db'
import { feedback } from '../feedback/feedback'
import { saveLessonStep } from '../db/lessonStep'
import { useLessonWrite } from './useLessonWrite'
import { ensureQuests } from '../db/game'
import {
  loadLessonInput,
  markIntroduced,
  saveAnswer,
  savePractice,
  undoAnswer,
  type UndoToken,
} from '../db/review'
import type { Card, Settings } from '../db/types'
import { lessonCelebrations, type Celebration } from '../game/celebrate'
import { nodeCardIds } from '../game/path'
import { questNews, type Quest } from '../game/quests'
import { answerXp, lessonXp, practiceXp, trainingLessonXp, XP } from '../game/xp'
import { stopSpeech } from '../media/speech'
import { now } from '../srs/clock'
import type { PoolCard } from '../srs/exercise'
import { gradeAuto, isCorrect, type AutoAnswer, type ExerciseType } from '../srs/grade'
import {
  afterGrade,
  afterIntro,
  afterPractice,
  buildLesson,
  currentTask,
  earnsXp,
  isFinished,
  isNewWordBonus,
  isTraining,
  prepareCurrent,
  startLesson,
  type LessonState,
  type TaskKind,
} from '../srs/lesson'
import { outcomes, Rating, type Grade, type Outcome } from '../srs/scheduler'
import { useToast } from '../ui/Toast'

/** Реакция на оценку переворота: «later» — «Снова», но слово уже возвращалось 3 раза и придёт в следующем уроке. */
export interface Reaction {
  kind: 'correct' | 'hard' | 'again' | 'later' | 'undo'
  id: number
}

interface Loaded {
  /** Слова урока (свежие — после каждого ответа). */
  cards: Map<string, Card>
  audio: Map<string, Blob>
  settings: Settings
  /** Все живые слова — для вариантов выбора. */
  pool: PoolCard[]
  poolById: Map<string, PoolCard>
}

/** Ответ проверен, плашка показана; урок идёт дальше по «ДАЛЕЕ». */
export interface Checked {
  correct: boolean
  typo?: boolean
  cardId: string
  exercise: ExerciseType
  /** «Пары»: время. */
  ms?: number
  /** Состояние урока после ответа (уже сохранено). */
  next: LessonState
}

export interface LessonApi {
  writeStatus: ReturnType<typeof useLessonWrite>['status']
  retry: () => void
  loaded: Loaded | null
  state: LessonState | null
  /** Проверенный ответ, ждущий «ДАЛЕЕ». */
  checked: Checked | null
  /** Можно отменить последнюю оценку. */
  canUndo: boolean
  reaction: Reaction | null
  /** Время урока от начала до конца, мс. */
  elapsedMs: number
  /** XP за урок вместе с бонусом за завершение (для итога). */
  totalXp: number
  /** Сколько раз отменяли оценку: часть ключа задания, чтобы вернувшееся задание было новым, а не гаснущим. */
  undoCount: number
  /** Праздники после итога (задания дня, стрик, уровень, достижения); null — урок ещё не записан. */
  celebrations: Celebration[] | null
  introDone: (cardId: string, durationMs: number) => void
  /** Переворот: оценка владельца, без плашки. */
  gradeFlip: (cardId: string, grade: Grade, outcome: Outcome<Card>, durationMs: number) => void
  /** Выбор и ввод: оценка по правилам 6.4 (или тренировка, если это лёгкое задание). */
  check: (cardId: string, answer: AutoAnswer) => void
  /** «Пары» собраны. */
  pairsDone: (durationMs: number) => void
  /** «ДАЛЕЕ» на плашке. */
  next: () => void
  undo: () => void
}

interface UndoSnapshot {
  state: LessonState
  token: UndoToken
}

export function useLesson(): LessonApi {
  const toast = useToast()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [state, setState] = useState<LessonState | null>(null)
  const [checked, setChecked] = useState<Checked | null>(null)
  const [undoSnap, setUndoSnap] = useState<UndoSnapshot | null>(null)
  const [reaction, setReaction] = useState<Reaction | null>(null)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [undoCount, setUndoCount] = useState(0)
  const [celebrations, setCelebrations] = useState<Celebration[] | null>(null)
  // Задания дня в начале урока — чтобы в конце понять, что выполнено именно этим уроком.
  const questsBefore = useRef<Quest[]>([])
  const startedAt = useRef(Date.now())
  const write = useLessonWrite()
  const reactionId = useRef(0)
  const pendingUndo = useRef<UndoSnapshot | null>(null)
  // Свежее состояние для обработчиков касаний: гаснущее задание держит старые обработчики,
  // и касание по нему не должно откатить урок назад.
  const live = useRef<{ state: LessonState | null; loaded: Loaded | null; checked: Checked | null }>({
    state: null,
    loaded: null,
    checked: null,
  })

  const prepare = (s: LessonState, l: Loaded) => prepareCurrent(s, { cards: l.cards, pool: l.pool, rng: Math.random })

  const commit = (nextState: LessonState, nextLoaded?: Loaded) => {
    live.current = { ...live.current, state: nextState, loaded: nextLoaded ?? live.current.loaded, checked: null }
    setState(nextState)
    setChecked(null)
    if (nextLoaded) setLoaded(nextLoaded)
  }

  const showChecked = (c: Checked, nextLoaded?: Loaded) => {
    live.current = { ...live.current, loaded: nextLoaded ?? live.current.loaded, checked: c }
    setChecked(c)
    if (nextLoaded) setLoaded(nextLoaded)
  }

  /** Касание относится к заданию, которое сейчас на экране, и ответ ещё не проверен. */
  const isCurrent = (kinds: TaskKind[], cardId: string) => {
    const { state: s, checked: c } = live.current
    const task = s ? currentTask(s) : undefined
    return !write.busy.current && s === state && !c && task !== undefined && kinds.includes(task.kind) && task.cardId === cardId
  }

  // Во время урока обновление приложения ждёт (SPEC 8.3).
  useEffect(() => {
    setUpdateBlocked(true)
    return () => {
      setUpdateBlocked(false)
      stopSpeech()
    }
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const at = now()
        const input = await loadLessonInput(db, at)
        questsBefore.current = await ensureQuests(db, at)
        const target = parseLessonTarget(window.location.hash)
        const mode =
          target.kind === 'node'
            ? { kind: 'node' as const, cardIds: nodeCardIds(input.cards, target.index) }
            : target.kind === 'training'
              ? { kind: 'training' as const, rng: Math.random }
              : target
        const plan = buildLesson(input.cards, input.deckOrder, at, input.limits, mode)
        const ids = new Set(plan.tasks.map((t) => t.cardId))
        const cards = new Map(input.cards.filter((c) => ids.has(c.id)).map((c) => [c.id, c]))
        // Свои записи произношения — заранее, чтобы озвучка при показе слова звучала сразу.
        const audioIds = [...cards.values()].flatMap((c) => (c.audioId ? [c.audioId] : []))
        const media = await db.media.bulkGet(audioIds)
        const audio = new Map<string, Blob>()
        for (const c of cards.values()) {
          const m = media.find((x) => x?.id === c.audioId)
          if (m) audio.set(c.id, m.blob)
        }
        const pool: PoolCard[] = input.cards.map((c) => ({
          id: c.id,
          deckId: c.deckId,
          front: c.front,
          back: c.back,
          introduced: c.state !== State.New || c.introducedAt !== undefined,
        }))
        if (!alive) return
        const l: Loaded = { cards, audio, settings: input.settings, pool, poolById: new Map(pool.map((p) => [p.id, p])) }
        startedAt.current = Date.now()
        commit(prepare(startLesson(plan), l), l)
      } catch {
        if (!alive) return
        toast({ message: 'Не получилось открыть урок' })
        navigate('path')
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const react = (kind: Reaction['kind']) => setReaction({ kind, id: ++reactionId.current })

  function save<T>(next: LessonState, job: (at: Date) => Promise<T>, saved: (value: T) => void) {
    const at = now()
    const elapsed = Date.now() - startedAt.current
    write.run('answer', () => saveLessonStep(db, at, next, () => job(at)), ({ value, finish }) => {
      setUndoSnap(null)
      pendingUndo.current = null
      if (finish) {
        setElapsedMs(elapsed)
        const { result, plan } = finish
        const list = lessonCelebrations({
          quests: questNews(questsBefore.current, result.quests),
          streak: result.streak,
          levelBefore: result.levelBefore,
          levelAfter: result.levelAfter,
          achievements: result.achievements,
        })
        setCelebrations(plan ? [...list, { kind: 'plan', freshLeft: plan.freshLeft, extraEstimate: plan.extraEstimate }] : list)
      }
      saved(value)
    })
  }

  /** Звук ответа: верно, «серия» на каждых 5 подряд, неверно. */
  const answerSound = (ok: boolean, next: LessonState) => {
    if (!ok) feedback('wrong')
    else feedback(next.streak > 0 && next.streak % XP.streakFrom === 0 ? 'streak' : 'correct')
  }

  const introDone = (cardId: string, durationMs: number) => {
    const { state, loaded } = live.current
    if (!state || !loaded || !isCurrent(['intro'], cardId)) return
    const p = loaded.poolById.get(cardId)
    let l = loaded
    if (p && !p.introduced) {
      const fresh = { ...p, introduced: true }
      const pool = loaded.pool.map((x) => (x.id === cardId ? fresh : x))
      l = { ...loaded, pool, poolById: new Map(loaded.poolById).set(cardId, fresh) }
    }
    const next = prepare(afterIntro(state, cardId), l)
    save(next, (at) => markIntroduced(db, cardId, at, durationMs), () => commit(next, l))
  }

  /** Оценка FSRS: считает XP, сохраняет одной транзакцией, двигает урок. */
  const applyGrade = (cardId: string, g: Grade, outcome: Outcome<Card>, durationMs: number, exercise: ExerciseType) => {
    const { state, loaded } = live.current
    if (!state || !loaded) return null
    const before = loaded.cards.get(cardId)
    if (!before) return null
    const ok = isCorrect(g)
    // Переворот: оценку ставит сам владелец — XP одинаковый при любой оценке, серию он не трогает.
    const selfGraded = exercise === 'flip'
    const xp = earnsXp(state, cardId)
      ? answerXp({ correct: ok, newWord: isNewWordBonus(state, cardId), streak: ok ? state.streak + 1 : 0, selfGraded })
      : 0
    const l = { ...loaded, cards: new Map(loaded.cards).set(cardId, outcome.card) }
    const next = prepare(afterGrade(state, cardId, g, outcome.card.due, outcome.log.review, xp, selfGraded), l)
    // Лучшая серия дня (задание «N верных подряд») — только задания, которые проверяет приложение.
    const combo = selfGraded ? undefined : next.streak
    const record = () => saveAnswer(db, { before, grade: g, outcome, exerciseType: exercise, durationMs, xp, combo })
    return { prev: state, next, l, record, ok }
  }

  const gradeFlip = (cardId: string, g: Grade, outcome: Outcome<Card>, durationMs: number) => {
    if (!isCurrent(['graded'], cardId)) return
    const r = applyGrade(cardId, g, outcome, durationMs, 'flip')
    if (!r) return
    if (!isFinished(r.next)) feedback(r.ok ? 'correct' : 'wrong')
    save(r.next, r.record, (token) => {
      commit(r.next, r.l)
      const comesBack = r.next.returns[cardId] !== r.prev.returns[cardId]
      react(g === Rating.Again ? (comesBack ? 'again' : 'later') : g === Rating.Hard ? 'hard' : 'correct')
      if (isFinished(r.next)) feedback('finish')
      else setUndoSnap({ state: r.prev, token })
    })
  }

  const check = (cardId: string, answer: AutoAnswer) => {
    const { state, loaded } = live.current
    if (!state || !loaded || !isCurrent(['graded', 'easy', 'practice'], cardId)) return
    const task = currentTask(state)!
    if (task.kind === 'easy' || task.kind === 'practice') {
      // Лёгкое задание в конце и задания тренировки: без оценки FSRS, половина XP.
      const xp = practiceXp(answer.correct)
      const next = prepare(afterPractice(state, xp, answer.correct, task.kind === 'practice'), loaded)
      answerSound(answer.correct, next)
      save(next, (at) => savePractice(db, at, xp, answer.durationMs, next.streak), () => {
        showChecked({ correct: answer.correct, cardId, exercise: answer.type, next })
      })
      return
    }
    const card = loaded.cards.get(cardId)
    if (!card) return
    const g = gradeAuto(answer)
    const outcome = outcomes(card, now(), loaded.settings.retention)[g]
    const r = applyGrade(cardId, g, outcome, answer.durationMs, answer.type)
    if (!r) return
    answerSound(r.ok, r.next)
    save(r.next, r.record, (token) => {
      showChecked({ correct: r.ok, typo: answer.typo, cardId, exercise: answer.type, next: r.next }, r.l)
      if (!isFinished(r.next)) pendingUndo.current = { state: r.prev, token }
    })
  }

  const pairsDone = (durationMs: number) => {
    const { state, loaded } = live.current
    const task = state ? currentTask(state) : undefined
    if (write.busy.current || !state || !loaded || live.current.checked || task?.kind !== 'pairs') return
    const xp = practiceXp(true) * (task.pairIds?.length ?? 0)
    const next = prepare(afterPractice(state, xp), loaded)
    feedback('correct')
    save(next, (at) => savePractice(db, at, xp, durationMs), () => {
      showChecked({ correct: true, cardId: '', exercise: 'pairs', ms: durationMs, next })
    })
  }

  const next = () => {
    const c = live.current.checked
    if (!c || checked !== c || write.busy.current) return
    commit(c.next)
    if (isFinished(c.next)) {
      feedback('finish')
      return
    }
    setUndoSnap(pendingUndo.current)
    pendingUndo.current = null
  }

  const undo = () => {
    const { loaded } = live.current
    if (!undoSnap || !loaded || live.current.checked || live.current.state !== state) return
    const { state: prev, token } = undoSnap
    write.run('undo', () => undoAnswer(db, token), () => {
      setUndoSnap(null)
      setUndoCount((n) => n + 1)
      commit(prev, {
        ...loaded,
        cards: new Map(loaded.cards).set(token.cardBefore.id, token.cardBefore),
      })
      react('undo')
    })
  }

  const shown = checked?.next ?? state
  return {
    loaded,
    state,
    checked,
    writeStatus: write.status,
    retry: write.retry,
    canUndo: write.status === 'idle' && undoSnap !== null && !checked,
    reaction,
    elapsedMs,
    totalXp: shown
      ? shown.xp +
        (isFinished(shown)
          ? (isTraining(shown) ? trainingLessonXp : lessonXp)(shown.checkedWrong, shown.checked)
          : 0)
      : 0,
    undoCount,
    celebrations,
    introDone,
    gradeFlip,
    check,
    pairsDone,
    next,
    undo,
  }
}
