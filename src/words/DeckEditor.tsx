import { Check, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { db } from '../db/db'
import { createDeck, deleteDeck, updateDeck } from '../db/decks'
import type { Deck, DeckColor } from '../db/types'
import { feedback } from '../feedback/feedback'
import { Button } from '../ui/Button'
import { FormSheet } from '../ui/FormSheet'
import { Sheet } from '../ui/Sheet'
import { useEditorSave } from './useEditorSave'
import { TextField } from '../ui/TextField'
import { useToast } from '../ui/Toast'
import { usePress } from '../ui/usePress'
import { DECK_COLOR_ORDER, DECK_COLORS, DECK_EMOJIS } from './deckLook'

interface DeckEditorProps {
  open: boolean
  /** Есть — правим эту колоду, нет — создаём новую */
  deck?: Deck
  /** Название новой колоды по умолчанию */
  defaultTitle?: string
  onClose: () => void
  onCreated?: (deck: Deck) => void
  onDeleted?: (deck: Deck, stamp: number) => void
}

/** Создание и правка колоды: название, эмодзи, цвет; удаление. */
export function DeckEditor({ open, deck, defaultTitle = '', onClose, onCreated, onDeleted }: DeckEditorProps) {
  const [title, setTitle] = useState('')
  const [emoji, setEmoji] = useState(DECK_EMOJIS[0])
  const [color, setColor] = useState<DeckColor>('green')
  const deleting = useRef(false)
  const toast = useToast()
  const [removing, setRemoving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const { sheet, saving, failed, submit } = useEditorSave(open)

  // Каждое открытие — с актуальными значениями, уже в первом кадре окна.
  // Только при открытии: обновления колоды из базы не сбивают ввод.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setTitle(deck?.title ?? defaultTitle)
      setEmoji(deck?.emoji ?? DECK_EMOJIS[0])
      setColor(deck?.color ?? 'green')
    }
  }

  const valid = title.trim().length > 0

  const save = () => {
    if (!valid) return
    const input = { title, emoji, color }
    if (deck) void submit(() => updateDeck(db, deck.id, input))
    else void submit(() => createDeck(db, input), onCreated)
  }

  const remove = async () => {
    if (!deck || deleting.current) return
    deleting.current = true
    setRemoving(true)
    let stamp: number
    try {
      stamp = await deleteDeck(db, deck.id)
    } catch {
      deleting.current = false
      setRemoving(false)
      toast({ message: 'Не удалось удалить колоду. Попробуй ещё раз.' })
      return
    }
    setConfirmDelete(false)
    setRemoving(false)
    onClose()
    onDeleted?.(deck, stamp)
  }

  return (
    <>
      <FormSheet
        ref={sheet} saving={saving} failed={failed}
        open={open}
        title={deck ? 'Колода' : 'Новая колода'}
        onCancel={onClose}
        onDone={save}
        doneDisabled={!valid}
      >
        <TextField
          label="Название"
          value={title}
          maxLength={40}
          placeholder="Например, Еда"
          enterKeyHint="done"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />

        <section>
          <h3 className="m-0 mb-2 text-small font-bold text-muted">Цвет</h3>
          <div role="radiogroup" aria-label="Цвет" className="flex flex-wrap gap-1">
            {DECK_COLOR_ORDER.map((c) => (
              <ColorDot key={c} color={c} selected={c === color} onSelect={() => setColor(c)} />
            ))}
          </div>
        </section>

        <section>
          <h3 className="m-0 mb-2 text-small font-bold text-muted">Значок</h3>
          <div role="radiogroup" aria-label="Значок" className="grid grid-cols-6 gap-2">
            {DECK_EMOJIS.map((e) => (
              <EmojiCell key={e} emoji={e} selected={e === emoji} onSelect={() => setEmoji(e)} />
            ))}
          </div>
        </section>

        {deck && (
          <Button
            variant="secondary"
            block
            icon={<Trash2 size={20} />}
            className="mt-2 text-danger-ink!"
            onClick={() => {
              deleting.current = false
              setConfirmDelete(true)
            }}
          >
            Удалить колоду
          </Button>
        )}
      </FormSheet>

      <Sheet
        open={confirmDelete}
        locked={removing}
        onClose={() => setConfirmDelete(false)}
        title={`Удалить «${deck?.title ?? ''}»?`}
        text="Колода и все её слова пропадут из списка. Пять секунд можно будет отменить."
      >
        <Button variant="danger" block onClick={() => void remove()}>
          Удалить
        </Button>
        <Button variant="secondary" block onClick={() => setConfirmDelete(false)}>
          Оставить
        </Button>
      </Sheet>
    </>
  )
}

function ColorDot({ color, selected, onSelect }: { color: DeckColor; selected: boolean; onSelect: () => void }) {
  const { pressed, pressHandlers } = usePress()
  const c = DECK_COLORS[color]
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={c.label}
      {...pressHandlers}
      data-pressed={pressed || undefined}
      onClick={() => {
        feedback('tap')
        onSelect()
      }}
      className="press-soft flex size-11 items-center justify-center rounded-full"
    >
      <span
        className="flex size-10 items-center justify-center rounded-full text-on-color"
        style={{
          background: c.fill,
          boxShadow: selected ? `0 0 0 3px var(--c-bg), 0 0 0 5px ${c.fill}` : undefined,
          scale: selected ? '0.8' : '1',
          transition: 'scale 340ms cubic-bezier(0.34, 1.4, 0.64, 1), box-shadow 200ms ease-out',
        }}
      >
        {selected && <Check size={22} strokeWidth={3} />}
      </span>
    </button>
  )
}

function EmojiCell({ emoji, selected, onSelect }: { emoji: string; selected: boolean; onSelect: () => void }) {
  const { pressed, pressHandlers } = usePress()
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={emoji}
      {...pressHandlers}
      data-pressed={pressed || undefined}
      onClick={() => {
        feedback('tap')
        onSelect()
      }}
      className={`press-soft flex h-12 items-center justify-center rounded-[14px] border-2 text-[26px] leading-none ${selected ? 'border-info bg-info-tint' : 'border-transparent'}`}
    >
      {emoji}
    </button>
  )
}
