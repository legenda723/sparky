import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { FOG_EDGE, FOG_LAST_ROW, FOG_OVERLAP } from '../src/path/fogLayout.ts'

// Проверяем именно картинки, которые получает телефон, включая сжатие WebP.
const width = 512
const stride = width * 4
const tile = (kind, theme) => sharp(`src/path/fog/fog-${kind}-${theme}.webp`).ensureAlpha().raw().toBuffer()

describe.each(['light', 'dark'])('туман пути (%s)', (theme) => {
  it.each(['edge', 'future'])('%s начинается прозрачно, густеет плавно и точно стыкуется с дымом', async (kind) => {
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

  it.each(['edge', 'future'])('%s слегка просвечивает у замка по всей ширине', async (kind) => {
    const edge = await tile(kind, theme)
    const y = (kind === 'edge' ? FOG_LAST_ROW.normal : FOG_LAST_ROW.future) + 45
    const opacity = Array.from({ length: width }, (_, x) => edge[y * stride + x * 4 + 3] / 255)
    expect(Math.min(...opacity)).toBeGreaterThan(0.84)
    expect(Math.max(...opacity)).toBeLessThan(0.95)
    // На всей высоте овала базовая дымка одинаковая слева и справа.
    // Объём дают цвет клубов и тонкие струйки поверх них.
    for (let row = y - 33; row <= y + 33; row++) {
      const start = row * stride + 3
      for (let x = 1; x < width; x++) {
        if (edge[start + x * 4] !== edge[start]) throw new Error(`Перепад плотности на высоте ${row}`)
      }
    }
  })

  it('сохраняет лёгкий тон и в глубине', async () => {
    const body = await tile('body', theme)
    const bg = theme === 'dark' ? 26 : 255
    let total = 0
    for (let i = 1; i < body.length; i += 4) total += Math.abs(body[i] - bg)
    const contrast = total / (body.length / 4)
    expect(contrast).toBeGreaterThan(theme === 'dark' ? 103 : 50)
    expect(contrast).toBeLessThan(theme === 'dark' ? 111 : 55)
  })

  it.each(['edge', 'future', 'body'])('%s без широких просветов в движении', async (kind) => {
    const fog = await tile(kind, theme)
    const wisp = await tile('wisp', theme)
    const bg = theme === 'dark' ? 26 : 255
    // Даже непрозрачная тень может выглядеть как провал. Ниже кромки сравниваем
    // среднюю яркость участков шириной с урок при разных положениях струек.
    const patch = 80
    let widest = 0
    for (let y = kind === 'body' ? 0 : 80; y < fog.length / stride; y += 4) {
      const moving = kind !== 'body' && y < wisp.length / stride
      for (const dx of moving ? [0, 128, 256, 384] : [0]) {
        const row = Array.from({ length: width }, (_, x) => {
          const i = y * stride + x * 4
          const value = bg + (fog[i + 1] - bg) * fog[i + 3] / 255
          if (!moving) return value
          const j = y * stride + ((x + dx) % width) * 4
          return value + (wisp[j + 1] - value) * wisp[j + 3] / 255
        })
        let sum = row.slice(0, patch).reduce((a, b) => a + b, 0)
        let min = sum
        let max = sum
        for (let x = 0; x < width; x++) {
          sum += row[(x + patch) % width] - row[x]
          min = Math.min(min, sum)
          max = Math.max(max, sum)
        }
        widest = Math.max(widest, (max - min) / patch)
      }
    }
    expect(widest).toBeLessThan(theme === 'dark' ? 12 : 10)
  })
})
