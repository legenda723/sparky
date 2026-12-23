import { Snowflake, Trash2 } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { addCard, updateCard, type CardText, type MediaInput } from '../db/cards'
import { db } from '../db/db'
import { ensureQuests } from '../db/game'
import type { Card, Id } from '../db/types'
import { useMinuteTick, useStepDeadline } from '../app/useMinuteTick'
import { now } from '../srs/clock'
import { cardStatus, nextShow, recallChance } from '../srs/status'
import { Button } from '../ui/Button'
import { FormSheet } from '../ui/FormSheet'
import { useEditorSave } from './useEditorSave'
import { ListRow } from '../ui/ListRow'
import { Switch } from '../ui/Switch'
import { TextField } from '../ui/TextField'
import { STATUS_LOOK } from './CardRow'
import { AudioField, ImageField } from './MediaFields'
import { normalizeWord } from './parseList'
import { useMediaBlob } from './useMediaUrl'

interface CardEditorProps {
  open: boolean
  deckId: Id
  /** Есть — правим, нет — новое слово */
  card?: Card
  /** Слова колоды — для пометки «уже есть» */
  existing: Card[]
  onClose: () => void
  onAdded?: (card: Card) => void
  onDelete?: (card: Card) => void
  onSuspend?: (card: Card, suspended: boolean) => void
}

const EMPTY: Required<CardText> = { front: '', back: '', transcription: '', example: '', exampleTranslation: '', note: '' }

// Английские поля: без автоисправления и заглавных.
const EN = { lang: 'en', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false } as const
/**
 * Синяя галочка на клавиатуре iPhone (как в форме колоды): нажал — клавиатура убирается.
 * autoComplete off — иначе iOS предлагает «Автозаполнить контакт».
 */
const DONE = {
  enterKeyHint: 'done',
  autoComplete: 'off',
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
  },
} as const

export function CardEditor({ open, deckId, card, existing, onClose, onAdded, onDelete, onSuspend }: CardEditorProps) {
  const [text, setText] = useState(EMPTY)
  const [media, setMedia] = useState<{ image?: MediaInput; audio?: MediaInput }>({})
  const [processing, setProcessing] = useState(false)
  const [recording, setRecording] = useState(false)
  const { sheet, saving, failed, submit } = useEditorSave(open)

  // Каждое открытие — с актуальными значениями, уже в первом кадре (не после него, иначе
  // окно выезжает пустым и поля «вспыхивают»). Пока лист открыт, правки снаружи не сбивают ввод.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setText({ ...EMPTY, ...(card ? pick(card) : {}) })
      setMedia({})
      setProcessing(false)
      setRecording(false)
    }
  }

  // Показываем только что выбранное, иначе сохранённое (null — владелец убрал).
  const savedImage = useMediaBlob(card?.imageId)
  const savedAudio = useMediaBlob(card?.audioId)
  const shown = (input: MediaInput, saved: Blob | undefined) => (input === undefined ? saved : (input?.blob ?? undefined))

  const set = (key: keyof CardText) => (e: { target: { value: string } }) => setText((t) => ({ ...t, [key]: e.target.value }))
  const valid = text.front.trim() !== '' && text.back.trim() !== ''
  const dup =
    text.front.trim() !== '' && existing.some((c) => c.id !== card?.id && normalizeWord(c.front) === normalizeWord(text.front))

  const disabled = !valid || saving || recording || processing
  const save = () => {
    if (disabled) return
    if (card) void submit(() => updateCard(db, card.id, text, media))
    else void submit(() => addCard(db, deckId, text, media), (added) => {
      // При сбое подбор повторится на пути и перед уроком. Слово уже сохранено.
      void ensureQuests(db, now()).catch(() => {})
      onAdded?.(added)
    })
  }

  return (
    <FormSheet ref={sheet} saving={saving} failed={failed} open={open} title={card ? 'Слово' : 'Новое слово'} onCancel={onClose} onDone={save} doneDisabled={disabled}>
      {card && <CardInfo card={card} />}
      <TextField
        label="Английский"
        placeholder="apple"
        value={text.front}
        onChange={set('front')}
        {...EN}
        {...DONE}
        error={dup ? 'Такое слово уже есть в колоде' : undefined}
      />
      <TextField label="Перевод" placeholder="яблоко" value={text.back} onChange={set('back')} {...DONE} />
      <TextField label="Транскрипция (необязательно)" placeholder="[ˈæp.əl]" value={text.transcription} onChange={set('transcription')} {...EN} {...DONE} />
      <ImageField
        onProcessing={setProcessing}
        blob={shown(media.image, savedImage)}
        pending={media.image === undefined && !!card?.imageId && !savedImage}
        onChange={(image) => setMedia((m) => ({ ...m, image }))} />
      <AudioField
        blob={shown(media.audio, savedAudio)}
        pending={media.audio === undefined && !!card?.audioId && !savedAudio}
        onChange={(audio) => setMedia((m) => ({ ...m, audio }))}
        onRecordingChange={setRecording}
      />
      <TextField label="Пример (необязательно)" value={text.example} onChange={set('example')} lang="en" {...DONE} />
      <TextField label="Перевод примера (необязательно)" value={text.exampleTranslation} onChange={set('exampleTranslation')} {...DONE} />
      <TextField label="Заметка (необязательно)" value={text.note} onChange={set('note')} {...DONE} />

      {card && (
        <>
          <section className="-mx-4 border-t-2 border-border">
            <ListRow
              icon={<Snowflake size={24} className="text-info" />}
              title="Заморозить"
              subtitle="Слово не попадётся в уроках"
              right={<Switch label="Заморозить" checked={card.suspended} onChange={(v) => onSuspend?.(card, v)} />}
            />
          </section>
          <Button variant="secondary" block icon={<Trash2 size={20} />} className="text-danger-ink!" onClick={() => onDelete?.(card)}>
            Удалить слово
          </Button>
        </>
      )}
    </FormSheet>
  )
}

function pick(card: Card): CardText {
  const { front, back, transcription, example, exampleTranslation, note } = card
  return { front, back, transcription, example, exampleTranslation, note }
}

/** Человеческая информация о слове (SPEC 7.3). */
function CardInfo({ card }: { card: Card }) {
  const { refresh } = useMinuteTick()
  const at = now()
  const status = cardStatus(card)
  useStepDeadline(status === 'learning' && card.due > at ? +card.due : undefined, refresh)
  const chance = recallChance(card, at)
  return (
    <div className="flex flex-col gap-1 rounded-card border-2 border-border bg-surface px-4 py-3">
      <span className="flex items-center gap-2 text-small font-extrabold text-text">
        <span className={`size-2.5 rounded-full ${STATUS_LOOK[status].dot}`} />
        {STATUS_LOOK[status].label}
      </span>
      {status === 'new' ? (
        <span className="text-small font-semibold text-muted">Ещё не учил — появится в уроке.</span>
      ) : (
        <>
          <span className="text-small font-semibold text-muted">Следующий показ: {nextShow(card, at)}</span>
          {chance !== null && (
            <span className="text-small font-semibold text-muted">Вспомнишь с вероятностью ~{Math.round(chance * 100)}%</span>
          )}
        </>
      )}
    </div>
  )
}
