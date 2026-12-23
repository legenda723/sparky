import { State } from 'ts-fsrs'
import { describe, expect, it } from 'vitest'
import { buildPath, reviewKey, type PathCard, type PathDeck } from './path'
import { deepInFog, itemId, KEEP_BEFORE, pathAnchorKey, pathView, selectedItem } from './pathView'

const deck = (id: string, order: number): PathDeck => ({ id, order, archived: false })

/** «k» — знакомое слово, «n» — новое. added — когда добавлены. */
function words(deckId: string, pattern: string, added = 0): PathCard[] {
  return [...pattern].map((ch, i) => ({
    id: `${deckId}-${i}`,
    deckId,
    order: i,
    createdAt: added,
    state: ch === 'n' ? State.New : State.Review,
    stability: 5,
    suspended: false,
  }))
}

const kinds = (v: ReturnType<typeof pathView>) => v.entries.map((e) => `${e.item.kind === 'node' ? e.item.state : e.item.kind}${e.fogged ? '~' : ''}`)

describe('что видно на пути', () => {
  it('под текущим — 2 места ясно и 2 под туманом, дальше путь не рисуется', () => {
    const v = pathView(buildPath([deck('a', 0)], words('a', 'n'.repeat(30))), false)
    expect(v.fog).toBe(true)
    // текущий, 2 закрытых ясно, 2 закрытых под туманом
    expect(kinds(v)).toEqual(['current', 'locked', 'locked', 'locked~', 'locked~'])
  })

  it('разделов нет: окно идёт по общей змейке через слова разных колод', () => {
    const m = buildPath([deck('a', 0), deck('b', 1)], [...words('a', 'kkkkknnnnn', 1), ...words('b', 'n'.repeat(25), 2)])
    expect(kinds(pathView(m, false))).toEqual(['passed', 'current', 'locked', 'locked', 'locked~', 'locked~'])
  })

  it('слов впереди мало — под текущим всё равно 2 места ясно и 2 под туманом: недостающие — будущие уроки', () => {
    const v = pathView(buildPath([deck('a', 0)], words('a', 'kkkkknn')), false)
    expect(kinds(v)).toEqual(['passed', 'current', 'ghost', 'future', 'future~', 'future~'])
    // Будущие уроки — на той же волне, подряд за последним местом.
    expect(v.entries.map((e) => e.index)).toEqual([0, 1, 2, 3, 4, 5])
    expect(v.futureTail).toBe(false)
  })

  it('слов впереди ровно на окно — 2 ясно и 2 под туманом, без лишних будущих уроков', () => {
    const v = pathView(buildPath([deck('a', 0)], words('a', 'n'.repeat(15))), false)
    expect(kinds(v)).toEqual(['current', 'locked', 'locked', 'ghost~', 'future~'])
    const w = pathView(buildPath([deck('a', 0)], words('a', 'n'.repeat(20))), false)
    expect(kinds(w)).toEqual(['current', 'locked', 'locked', 'locked~', 'ghost~'])
  })

  it('над текущим — не больше 6 мест, остальные пройденные — «Показать ещё»', () => {
    const m = buildPath([deck('a', 0)], words('a', 'k'.repeat(50) + 'nnnnn'))
    const v = pathView(m, false)
    const cur = v.entries.findIndex((e) => e.item.kind === 'node' && e.item.state === 'current')
    expect(cur).toBe(KEEP_BEFORE)
    expect(v.hiddenBefore).toBeGreaterThan(0)
    expect(v.hiddenBefore + v.entries.filter((e) => e.item.kind === 'node').length).toBe(11)
    expect(pathView(m, true).hiddenBefore).toBe(0)
  })

  it('всё пройдено — путь до места следующего урока и четыре будущих: два на чистом месте, два в дыму', () => {
    const v = pathView(buildPath([deck('a', 0), deck('b', 1)], [...words('a', 'kkkkk'), ...words('b', 'kkkkk', 1)]), false)
    expect(kinds(v)).toEqual(['passed', 'passed', 'ghost', 'future~', 'future~', 'future~', 'future~'])
    expect(v.futureTail).toBe(true)
  })

  it('слов нет — пусто, без тумана', () => {
    expect(pathView(buildPath([deck('a', 0)], []), false)).toEqual({ hiddenBefore: 0, anchorIndex: -1, entries: [], fog: false, futureTail: false })
  })

  it.each([0, 1, 6, 11])('пройдено %i уроков — открываем у текущего, за ним ещё четыре ряда', (done) => {
    const model = buildPath([deck('a', 0)], words('a', 'k'.repeat(done * 5) + 'n'))
    const v = pathView(model, false)
    expect(v.entries[v.anchorIndex].item).toBe(model.current)
    expect(v.entries.length - v.anchorIndex - 1).toBe(4)
  })

  it('всё пройдено — открываем у места следующего урока даже без повторений', () => {
    const model = buildPath([deck('a', 0)], words('a', 'k'.repeat(55)))
    for (const expanded of [false, true]) {
      const v = pathView(model, expanded)
      expect(v.entries[v.anchorIndex].item.kind).toBe('ghost')
      expect(v.anchorIndex).toBe(expanded ? 11 : KEEP_BEFORE)
      expect(v.entries.length - v.anchorIndex - 1).toBe(4)
    }
  })

  it('возврат колоды меняет место следующего урока, раскрытие старых уроков — нет', () => {
    const decks = [deck('a', 0), deck('b', 1)]
    const first = words('a', 'kkkkk')
    const before = buildPath(decks, first)
    const restored = buildPath(decks, [...first, ...words('b', 'k'.repeat(50), 1)])
    const key = pathAnchorKey(pathView(restored, false))
    expect(key).not.toBe(pathAnchorKey(pathView(before, false)))
    expect(key).toBe(pathAnchorKey(pathView(restored, true)))
  })

  it('5000 слов — на экране не больше ~11 мест', () => {
    const v = pathView(buildPath([deck('a', 0)], words('a', 'k'.repeat(4990) + 'n'.repeat(10))), false)
    expect(v.entries.length).toBeLessThanOrEqual(KEEP_BEFORE + 1 + 4 + 3)
  })
})

describe('касания под туманом', () => {
  it('повторение в конце пути не подменяет три доступных будущих урока', () => {
    const model = buildPath([deck('a', 0)], words('a', 'k'.repeat(55)))
    const view = pathView(model, false)
    const review = reviewKey(model, 1)
    expect(selectedItem(view, 'ghost:+')?.key).toBe(review)
    const deep = deepInFog(view)
    const future = view.entries.filter(({ item }) => item.kind === 'future' && !deep.has(item.key))
    expect(future).toHaveLength(3)
    for (const { item } of future) {
      const found = selectedItem(view, itemId(item))
      expect(found).toBe(item)
      expect(found?.key).not.toBe(review)
    }
  })

  it('первое место под туманом (лёгкая дымка) нажимается, глубже — нет', () => {
    const v = pathView(buildPath([deck('a', 0)], words('a', 'n'.repeat(30))), false)
    expect([...deepInFog(v)]).toEqual(['n:4'])
  })

  it('под текущим будущие уроки: в дымке нажимается, глубже — нет', () => {
    const v = pathView(buildPath([deck('a', 0)], words('a', 'kkkkknn')), false)
    expect([...deepInFog(v)]).toEqual(['~2'])
  })

  it('всё пройдено: два будущих на чистом месте и третий в дымке нажимаются, четвёртый — нет', () => {
    const v = pathView(buildPath([deck('a', 0)], words('a', 'kkkkk')), false)
    expect([...deepInFog(v)]).toEqual(['~3'])
  })
})
