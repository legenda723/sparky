import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { FOG_EDGE, FOG_OVERLAP } from '../src/path/fogLayout.ts'

// Проверяем именно картинки, которые получает телефон, включая сжатие WebP.
const width = 512
const stride = width * 4
const tile = (kind, theme) => sharp(`src/path/fog/fog-${kind}-${theme}.webp`).ensureAlpha().raw().toBuffer()

describe.each(['light', 'dark'])('туман пути (%s)', (theme) => {
  it.each(['edge', 'future'])('%s начинается прозрачно, густеет неровно и точно стыкуется с дымом', async (kind) => {
    const edge = await tile(kind, theme)
    const body = await tile('body', theme)
    expect(edge.length).toBe(stride * (FOG_EDGE + FOG_OVERLAP))
    expect(body.length).toBe(stride * 512)
    expect(edge.subarray(stride * FOG_EDGE).equals(body.subarray(0, stride * FOG_OVERLAP))).toBe(true)

    // Если дым резко проявляется одновременно по всей ширине, в движении видна полоса.
    let widest = 0
    for (let y = 0; y < FOG_EDGE; y++) {
      let abrupt = 0
      for (let x = 0; x < width; x++) {
        const i = y * stride + x * 4 + 3
        if (y === 0 && edge[i] !== 0) throw new Error('Верхняя строка должна быть прозрачной')
        if (y > 0 && Math.abs(edge[i] - edge[i - stride]) >= 6) abrupt++
      }
      widest = Math.max(widest, abrupt)
    }
    expect(widest).toBeLessThan(width / 2)
  })

  it.each(['edge', 'future'])('%s имеет пологую кромку без полосы и больших перепадов', async (kind) => {
    const edge = await tile(kind, theme)
    // Уровень в 20 % от контраста плотного дыма с фоном. Смотрим всю ширину
    // движущейся плитки, включая то, что при входе находится за экраном.
    const bg = theme === 'dark' ? 26 : 255
    const threshold = theme === 'dark' ? 23 : 11
    const heights = Array.from({ length: width }, (_, x) => {
      for (let y = 0; y < FOG_EDGE; y++) {
        const i = y * stride + x * 4
        if (Math.abs(edge[i + 1] - bg) * edge[i + 3] / 255 >= threshold) return y
      }
      return FOG_EDGE
    })
    const span = Math.max(...heights) - Math.min(...heights)
    expect(span).toBeGreaterThanOrEqual(6)
    expect(span).toBeLessThanOrEqual(18)
    const mean = heights.reduce((sum, h) => sum + h, 0) / width
    expect(mean).toBeGreaterThanOrEqual(39)
    expect(mean).toBeLessThanOrEqual(45)
  })
})
