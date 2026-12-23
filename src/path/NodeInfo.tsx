// Содержимое всплывашек пути (DESIGN.md → «Всплывашка узла»).
import { RotateCcw } from 'lucide-react'
import type { PathData } from '../db/path'
import type { PathNode } from '../game/path'
import { plural } from '../srs/status'
import { Button } from '../ui/Button'

const words = (n: number) => `${n} ${plural(n, 'слово', 'слова', 'слов')}`
const newWords = (n: number) => `${n} ${plural(n, 'новое слово', 'новых слова', 'новых слов')}`

function Title({ children }: { children: string }) {
  return <div className="text-body font-black text-text">{children}</div>
}

function Text({ children }: { children: string }) {
  return <p className="m-0 mt-1 text-small font-semibold text-muted">{children}</p>
}

interface NodeInfoProps {
  node: PathNode
  /** Сколько узлов на пути. */
  total: number
  data: PathData
  onStart: (index: number) => void
  onReview: () => void
  /** «Ещё 5 новых слов» (SPEC 6.5). */
  onMore: () => void
}

export function NodeInfo({ node, total, data, onStart, onReview, onMore }: NodeInfoProps) {
  const title = `Урок ${node.index + 1} из ${total}`
  const { today } = data

  if (node.state === 'locked') {
    return (
      <>
        <Title>{title}</Title>
        <Text>Сначала пройди уроки выше</Text>
      </>
    )
  }

  if (node.state === 'passed' || node.state === 'mastered') {
    return (
      <>
        <Title>{`${title} · ${node.state === 'mastered' ? 'освоен 👑' : 'пройден'}`}</Title>
        <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
          {node.cardIds.map((id) => {
            const w = data.words.get(id)
            return w ? (
              <li key={id} className="truncate text-small font-bold text-text">
                <span lang="en">{w.front}</span> <span className="text-muted">— {w.back}</span>
              </li>
            ) : null
          })}
        </ul>
      </>
    )
  }

  // Текущий: сначала повторения к сроку (решение владельца) — этот же урок становится уроком повторения.
  if (today.dueNow > 0) return <ReviewInfo due={today.dueNow} onStart={onReview} />

  const left = node.cardIds.length - node.introduced
  const resumed = today.resumedIds ?? []
  // После разморозки старого слова начатое могло сдвинуться в другой узел.
  const resume = data.resumeNode ?? node
  const pending = resumed.filter((id) => resume.cardIds.includes(id)).length
  const n = Math.min(left - pending, today.newAvailable - resumed.length, data.newPerLesson)
  if (pending > 0) {
    return (
      <>
        <Title>{`Урок ${resume.index + 1} из ${total}`}</Title>
        <Text>{`Осталось закончить ${words(pending)}`}</Text>
        {n > 0 && <Text>{newWords(n)}</Text>}
        <div className="mt-4">
          <Button block onClick={() => onStart(resume.index)}>Продолжить</Button>
        </div>
      </>
    )
  }
  if (n === 0) {
    const est = data.plan.extraEstimate
    return (
      <>
        <Title>{title}</Title>
        <Text>Новые слова на сегодня — всё</Text>
        {today.nextStep ? (
          <Text>{`Ближайшее повторение в ${today.nextStep.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`}</Text>
        ) : (
          <div className="mt-4">
            <Button variant="secondary" block onClick={onMore}>
              {`Ещё ${Math.min(5, left)} новых слов`}
            </Button>
            <p className="m-0 mt-1 text-center text-caption font-bold text-muted">
              {`≈ ${est} ${plural(est, 'повторение', 'повторения', 'повторений')} за неделю`}
            </p>
          </div>
        )}
      </>
    )
  }
  return (
    <>
      <Title>{title}</Title>
      <Text>{n < left ? `${newWords(n)} из ${left}` : newWords(n)}</Text>
      <div className="mt-4">
        <Button block onClick={() => onStart(node.index)}>
          Начать
        </Button>
      </div>
    </>
  )
}

/**
 * Плашка «ТРЕНИРОВКА», когда тренироваться пока нельзя: есть повторения (сначала повторения — решение владельца)
 * или знакомых слов ещё нет.
 */
export function TrainingInfo({ due, onReview }: { due: number; onReview: () => void }) {
  if (due === 0) {
    return (
      <>
        <Title>Тренировка</Title>
        <Text>Тренировка — по знакомым словам. Пройди первый урок, и она откроется</Text>
      </>
    )
  }
  return (
    <>
      <Title>Тренировка</Title>
      <Text>{`Сначала повтори ${words(due)} — потом тренировка`}</Text>
      <div className="mt-4">
        <Button variant="info" block icon={<RotateCcw size={22} strokeWidth={2.75} />} onClick={onReview}>
          Повторить
        </Button>
      </div>
    </>
  )
}

/**
 * Урок повторения на пути (решение владельца 2026-10-28: отдельной кнопки «ПОВТОРИТЬ» нет): текущий урок,
 * пока есть повторения к сроку, или место следующего урока, когда новые слова кончились.
 */
export function ReviewInfo({ due, onStart }: { due: number; onStart: () => void }) {
  return (
    <>
      <Title>{`Сегодня повторить ${words(due)}`}</Title>
      <div className="mt-4">
        <Button block onClick={onStart}>
          Начать
        </Button>
      </div>
    </>
  )
}

/** Место следующего урока в конце пути (закрытый круг с замком). */
export function GhostInfo({ onAdd }: { onAdd: () => void }) {
  return (
    <>
      <Title>Новый урок</Title>
      <Text>Добавь слова в любую колоду — каждые 5 новых слов становятся уроком</Text>
      <div className="mt-4">
        <Button block onClick={onAdd}>
          Добавить слова
        </Button>
      </div>
    </>
  )
}
