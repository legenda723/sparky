// Что из пути видно на экране (SPEC 7.1, решения этапа 7): путь всегда занимает 1–2 экрана,
// сколько бы ни было уроков. Над текущим узлом — несколько последних пройденных (остальные — «Показать ещё»),
// под ним — немного пути, дальше туман. Путь — одна змейка без разделов (решение владельца 2026-10-27). Чистая функция.
import type { PathItem, PathModel } from './path'

/** Мест над текущим (остальные пройденные — под кнопкой «Показать ещё»). */
export const KEEP_BEFORE = 6
/** Мест под текущим, видных ясно. */
export const AHEAD_CLEAR = 2
/** Ещё мест под облаками тумана — дальше путь не рисуется. */
export const AHEAD_FOGGED = 2

export interface ViewEntry {
  item: PathItem
  /** Место на пути (для волны змейки). */
  index: number
  /** Под облаками тумана. */
  fogged: boolean
}

export interface PathView {
  /** Пройденных уроков над видимой частью (кнопка «Показать ещё N»). */
  hiddenBefore: number
  /** Номер ряда в окне, к которому едем при входе. −1 у пустого пути. */
  anchorIndex: number
  entries: ViewEntry[]
  /** Внизу туман (путь не пуст). */
  fog: boolean
  /**
   * Всё пройдено — путь кончается будущими уроками: первые FUTURES_CLEAR из них на чистом месте, туман опущен
   * под них. Иначе туман — сразу за 2 местами под текущим.
   */
  futureTail: boolean
}

export const itemId = (item: PathItem) => `${item.kind}:${item.key}`

/** Будущие уроки есть только в видимом окне. У каждого свой ключ даже тогда,
 * когда место следующего урока занято повторением. */
export function selectedItem(view: PathView, id: string): PathItem | undefined {
  return view.entries.find(({ item }) => itemId(item) === id)?.item
}

/** У места следующего урока всегда один ключ «+», но при возврате колоды
 * оно переезжает. Номер на всей змейке, в отличие от ряда в окне, не меняется
 * при «Показать ещё» — тогда оставляем прокрутку там, где её поставил владелец. */
export function pathAnchorKey(view: PathView): string | undefined {
  const entry = view.entries[view.anchorIndex]
  return entry && `${entry.item.key}:${entry.index}`
}

/** showAll — владелец показал все пройденные уроки. */
export function pathView(model: PathModel, showAll: boolean): PathView {
  const items = model.items
  if (items.length === 0) return { hiddenBefore: 0, anchorIndex: -1, entries: [], fog: false, futureTail: false }
  const cur = model.current
  // Над якорем — не больше KEEP_BEFORE мест.
  const anchor = cur ? items.findIndex((x) => x.key === cur.key) : items.length - 1
  const start = showAll ? 0 : Math.max(0, anchor - KEEP_BEFORE)
  const hiddenBefore = items.slice(0, start).filter((x) => x.kind === 'node').length

  const anchorIndex = anchor - start
  if (!cur) return { hiddenBefore, anchorIndex, entries: withFuture(entries(items, start, items.length)), fog: true, futureTail: true }

  // Под текущим — всегда AHEAD_CLEAR мест ясно и AHEAD_FOGGED под туманом (просьба владельца 2026-10-27);
  // слов впереди не хватает — места достраивают будущие уроки. Дальше путь не рисуется.
  const ahead = AHEAD_CLEAR + AHEAD_FOGGED
  const end = Math.min(items.length, anchor + 1 + ahead)
  const list = entries(items, start, end)
  const missing = anchor + 1 + ahead - end
  for (let k = 0; k < missing; k++) {
    list.push({ item: { kind: 'future', key: `~${k}` }, index: list.at(-1)!.index + 1, fogged: false })
  }
  for (let e = list.length - AHEAD_FOGGED; e < list.length; e++) list[e].fogged = true
  return { hiddenBefore, anchorIndex, entries: list, fog: true, futureTail: false }
}

/**
 * Путь всегда уходит в туман (решение владельца): когда всё пройдено (текущего нет), в конец подряд добавляются
 * будущие уроки: первые FUTURES_CLEAR — на чистом месте, остальные уходят в туман.
 */
/** Будущих уроков в конце пути, когда настоящие места кончились. */
export const FUTURES = 4
/**
 * Сколько из них на чистом месте. Два — туман стоит там же, где стоял, пока в конце раздела был сундук-цель
 * (просьба владельца после того, как сундуки убрали: «опусти дым, как был»).
 */
export const FUTURES_CLEAR = 2

function withFuture(list: ViewEntry[]): ViewEntry[] {
  if (list.length === 0 || list.some((e) => e.fogged)) return list
  const next = list.at(-1)!.index + 1
  // Будущие уроки подряд: первые FUTURES_CLEAR на чистом месте, дальше уходят в дым (туман ставит экран).
  const futures: ViewEntry[] = Array.from({ length: FUTURES }, (_, k) => ({
    item: { kind: 'future', key: `~${k}` },
    index: next + k,
    fogged: true,
  }))
  return [...list, ...futures]
}

function entries(items: PathItem[], from: number, to: number): ViewEntry[] {
  return items.slice(from, to).map((item, k) => ({ item, index: from + k, fogged: false }))
}

/**
 * Касания под туманом (просьба владельца 2026-10-27): первое место под туманом ещё хорошо видно (лёгкая дымка) —
 * нажимается; глубже — не нажимается. Будущие уроки на чистом месте (первые FUTURES_CLEAR) — как обычные места.
 * Возвращает ключи мест, которые не нажимаются.
 */
export function deepInFog(view: PathView): ReadonlySet<string> {
  const fogged = view.entries.filter((e) => e.fogged)
  const skip = view.futureTail ? FUTURES_CLEAR : 0
  return new Set(fogged.slice(skip + 1).map((e) => e.item.key))
}
