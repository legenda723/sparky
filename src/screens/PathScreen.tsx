// Экран «Путь» (SPEC 7.1): одна извилистая змейка узлов (без разделов), туман впереди; повторения — уроком на пути.
import { useReducedMotion } from 'motion/react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { navigate, openLesson, type LessonTarget } from '../app/routes'
import { db } from '../db/db'
import { useCachedLiveQuery } from '../db/liveCache'
import { ensureQuests, moreNewWords, settleDay } from '../db/game'
import { loadPath, PATH_KEY, type PathData } from '../db/path'
import { reviewKey, type PathItem, type PathNode } from '../game/path'
import { deepInFog, pathAnchorKey, pathView } from '../game/pathView'
import { unlockSpeech } from '../media/speech'
import { Fog } from '../path/Fog'
import { GhostInfo, NodeInfo, ReviewInfo, TrainingInfo } from '../path/NodeInfo'
import { TrainingBanner } from '../path/TrainingBanner'
import { StreakChip, StreakInfo } from '../path/PathBar'
import { itemId, PathTrack, ROW } from '../path/PathTrack'
import { pathScrollSize } from '../path/pathScroll'
import { now } from '../srs/clock'
import { dayKey } from '../srs/day'
import { plural } from '../srs/status'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { Popover } from '../ui/Popover'
import { TextButton } from '../ui/TextButton'
import { useToast } from '../ui/Toast'

type Selected = { id: string }

/** Всплывашка полосы сверху (не место пути). */
const STREAK_ID = 'bar:streak'
const TRAINING_ID = 'bar:training'

/**
 * Новый день (и первое открытие): пропуски закрываются заморозками или стрик сгорает, выбираются задания дня.
 * Запись в базе — путь обновится сам (liveQuery).
 */
function useSettleDay(tick: number) {
  const toast = useToast()
  const today = dayKey(now())
  useEffect(() => {
    void (async () => {
      try {
        const s = await settleDay(db, now())
        // Тост — по факту записи: заморозка тратится один раз, и повторный запуск её уже не найдёт.
        if (s.frozen.length > 0) toast({ message: 'Заморозка сохранила стрик ❄️' })
        await ensureQuests(db, now())
      } catch {
        // Не вышло — попробуем при следующем открытии; путь показывается и без этого.
      }
    })()
    // Раз в минуту и при возврате в приложение (tick): наступил новый день (после 04:00) — сверка и задания.
    // Если день тот же, это одно короткое чтение.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, tick])
}

/** Раз в минуту и при возврате в приложение — свежий счёт: слова в обучении подходят по времени. */
function useMinuteTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick((t) => t + 1)
    const timer = window.setInterval(bump, 60_000)
    const onVisible = () => document.visibilityState === 'visible' && bump()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return tick
}

function startLesson(target: LessonTarget) {
  // iOS разрешает озвучку только из касания — «будим» её здесь на весь урок.
  unlockSpeech()
  openLesson(target)
}

function findItem(data: PathData, id: string): PathItem | null {
  return data.path.items.find((x) => itemId(x) === id) ?? null
}

/** Касание будущего урока — та же подсказка, что у места следующего урока («добавь слова»). */
const GHOST_ID = 'ghost:+'

export function PathScreen() {
  const tick = useMinuteTick()
  useSettleDay(tick)
  const data = useCachedLiveQuery(PATH_KEY, () => loadPath(db, now()), [tick])
  const reduce = useReducedMotion() ?? false
  const toast = useToast()
  const viewportRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const tailRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const refs = useRef(new Map<string, HTMLElement>())
  const anchor = useRef<HTMLElement | null>(null)
  const [selected, setSelected] = useState<Selected | null>(null)
  const [showAll, setShowAll] = useState(false)

  const view = useMemo(() => (data ? pathView(data.path, showAll) : null), [data, showAll])
  // Под туманом: место в лёгкой дымке нажимается, глубже — нет.
  const deep = useMemo(() => (view ? deepInFog(view) : new Set<string>()), [view])

  // Край и густота дыма привязаны к последнему ряду, какой бы длины ни был путь.
  const futureTail = view?.futureTail ?? false
  const [lastRow, setLastRow] = useState<number | null>(null)
  useLayoutEffect(() => {
    const track = trackRef.current
    // Размеры до анимации входа экрана, иначе край съезжает на несколько пикселей.
    if (track && view?.fog) setLastRow(track.offsetTop + track.offsetHeight - ROW)
  }, [view])

  // Положение не зависит от того, есть ли сейчас повторения. Когда всё пройдено,
  // окно пути привязано к месту следующего урока, а не к первому пройденному.
  const reviewAt = data ? reviewKey(data.path, data.today.dueNow) : undefined
  const currentKey = view ? pathAnchorKey(view) : undefined
  // Высота от центра текущего места до конца последнего ряда. Нижние 60 %
  // видимой области уже заняты путём. Остальное рисуем за её краем для «резинки».
  const below = view?.fog ? (view.entries.length - view.anchorIndex - 0.5) * ROW : 0
  const scrolledTo = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    const box = scrollRef.current
    const viewport = viewportRef.current
    const tail = tailRef.current
    if (!box || !viewport) return
    if (!currentKey || !tail) {
      // На пустом пути тоже выбираем два технических пикселя сразу.
      box.style.height = ''
      box.scrollTop = 2
      scrolledTo.current = undefined
      return
    }
    // Обе высоты меняются в одном кадре. Без transition-none даже переход
    // в 1 мс при «Уменьшении движения» оставляет старый предел прокрутки.
    const fit = (visible: number) => {
      const size = pathScrollSize(visible, below)
      box.style.height = `${size.height}px`
      tail.style.height = `${size.tail}px`
    }
    let height = viewport.clientHeight
    fit(height)
    if (currentKey !== scrolledTo.current) {
      setSelected(null)
      // Первый кадр уже на нижней границе. К следующему уроку едем плавно.
      const smooth = scrolledTo.current !== undefined && !reduce
      box.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'instant' })
      scrolledTo.current = currentKey
    }

    // При изменении доступной высоты на iPhone сохраняем нижнюю границу,
    // но не возвращаем вниз того, кто листает пройденные уроки.
    const resize = new ResizeObserver(() => {
      if (height === viewport.clientHeight) return
      const atEnd = box.scrollHeight - box.clientHeight - box.scrollTop < 1
      height = viewport.clientHeight
      fit(height)
      if (atEnd) box.scrollTop = box.scrollHeight
    })
    resize.observe(viewport)
    return () => resize.disconnect()
  }, [currentKey, below, reduce])

  const setRef = (id: string, el: HTMLElement | null) => {
    if (el) refs.current.set(id, el)
    else refs.current.delete(id)
  }

  /** anchorId — над чем открыть всплывашку, если не над самим местом (будущий урок показывает подсказку «+»). */
  const show = (s: Selected, anchorId = s.id) => {
    anchor.current = refs.current.get(anchorId) ?? null
    setSelected(s)
  }

  const select = (item: PathItem) => {
    const id = itemId(item)
    if (item.kind === 'future') {
      // Будущий урок — как место следующего урока: «добавь слова».
      show({ id: GHOST_ID }, id)
      return
    }
    show({ id })
  }

  const found = data && selected ? findItem(data, selected.id) : null
  const nodeCount = data ? data.path.items.filter((x) => x.kind === 'node').length : 0
  const barOpen = selected?.id === STREAK_ID || selected?.id === TRAINING_ID ? selected.id : null
  const close = () => setSelected(null)
  const hasDue = !!data && data.today.due > 0

  /** Плашка «ТРЕНИРОВКА»: сначала повторения (всплывашка «Сначала повтори» и «ПОВТОРИТЬ»), иначе — тренировка. */
  const training = () => {
    if (hasDue || !data?.plan.known) show({ id: TRAINING_ID })
    else startLesson({ kind: 'training' })
  }

  return (
    <div className="relative flex h-full flex-col bg-bg">
      {/* Шапка не прокручивается. Высота строки — 44, как у чипа стрика. */}
      <header className="flex min-h-11 shrink-0 items-center gap-1 bg-bg pt-[calc(12px+var(--safe-top))] pr-[calc(16px+var(--safe-right))] pb-2 pl-[calc(16px+var(--safe-left))]">
        <h1 className="m-0 min-w-0 flex-1 truncate text-title leading-11 font-black text-text">Путь</h1>
        {data && <StreakChip header={data.header} chipRef={(el) => setRef(STREAK_ID, el)} onClick={() => show({ id: STREAK_ID })} />}
      </header>

      {/* Видимое окно обрезает только рисунок под панелью, сам список остаётся целым при оттягивании. */}
      <div ref={viewportRef} className="relative min-h-0 flex-1 overflow-clip">
        <div ref={scrollRef} className="no-scrollbar relative h-full overflow-x-clip overflow-y-auto overscroll-y-contain transition-none">
          {/* 2 px для «резинки» даже на коротком пути. Добавляем их сверху и сразу прокручиваем. */}
          <div className="flex min-h-[calc(100%+2px)] flex-col bg-bg pt-[10px] pr-[calc(16px+var(--safe-right))] pl-[calc(16px+var(--safe-left))]">
            {data && view && data.path.items.length === 0 && (
              <EmptyState title="Добавь первые слова" text="Каждые 5 слов — новый урок на пути. Слова добавляешь ты сам — те, что встречаешь.">
                <Button block onClick={() => navigate('words')}>
                  Добавить первые слова
                </Button>
              </EmptyState>
            )}
            {data && view && view.entries.length > 0 && (
              <div className="relative flex flex-1 flex-col">
                {/* Одна змейка без разделов: колоды — только папки во вкладке «Слова» (решение владельца 2026-10-27).
                    Наверху — плашка «ТРЕНИРОВКА» на месте прежней плашки раздела, прилипает к верху так же.
                    Обёртка без фона: фон-прямоугольник был виден поверх тумана как «вырезанная» рамка (владелец 2026-10-28). */}
                <div className="sticky -top-2 z-10 pt-2 pb-2">
                  <TrainingBanner ref={(el) => setRef(TRAINING_ID, el)} onClick={training} />
                </div>
                {view.hiddenBefore > 0 && (
                  <div className="mt-2 flex justify-center">
                    <TextButton onClick={() => setShowAll(true)}>
                      {`Показать ещё ${view.hiddenBefore} ${plural(view.hiddenBefore, 'пройденный урок', 'пройденных урока', 'пройденных уроков')}`}
                    </TextButton>
                  </div>
                )}
                <div ref={trackRef} className="mt-4">
                  <PathTrack
                    entries={view.entries}
                    color="green"
                    nodeCount={nodeCount}
                    setRef={setRef}
                    onSelect={select}
                    deep={deep}
                    futureTail={futureTail}
                    review={reviewAt ? { key: reviewAt, count: data.today.due } : undefined}
                  />
                </div>
                {/* На высоком экране дополняем туман до нижнего края видимой области. */}
                <div ref={tailRef} aria-hidden className="shrink-0 transition-none" />
                {view.fog && lastRow !== null && <Fog lastRow={lastRow} futureTail={futureTail} />}
              </div>
            )}
          </div>
        </div>
      </div>

      <Popover open={!!found || barOpen !== null} onClose={close} anchorRef={anchor} width={300} gap={barOpen ? 8 : 22}>
        {barOpen === STREAK_ID && data && <StreakInfo header={data.header} />}
        {barOpen === TRAINING_ID && data && (
          <TrainingInfo
            due={data.today.due}
            onReview={() => {
              close()
              startLesson({ kind: 'review' })
            }}
          />
        )}
        {found && data && found.kind === 'node' ? (
          <NodeInfo
            node={found}
            total={nodeCount}
            data={data}
            onStart={() => {
              const node = found as PathNode
              close()
              startLesson({ kind: 'node', index: node.index })
            }}
            onReview={() => {
              close()
              startLesson({ kind: 'review' })
            }}
            onMore={() => {
              close()
              // Касание «будит» озвучку сразу, урок открывается, когда лимит уже поднят.
              unlockSpeech()
              void moreNewWords(db, now())
                .then((target) => target && openLesson(target))
                .catch(() => toast({ message: 'Не получилось добавить новые слова' }))
            }}
          />
        ) : found && data && found.kind === 'ghost' && found.key === reviewAt ? (
          <ReviewInfo
            due={data.today.due}
            onStart={() => {
              close()
              startLesson({ kind: 'review' })
            }}
          />
        ) : found && found.kind === 'ghost' ? (
          <GhostInfo
            onAdd={() => {
              close()
              navigate('words')
            }}
          />
        ) : null}
      </Popover>
    </div>
  )
}
