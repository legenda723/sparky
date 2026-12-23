import { expect, it } from 'vitest'
import { pathScrollSize } from './pathScroll'

// Видимая область без шапки и меню. В том числе переход от высоты iPhone
// к высокому окну, где места для всего рисунка хватает без запаса за краем.
it.each([557, 629, 720, 815, 877])('с высотой %i нижний предел совпадает со стартом', (visible) => {
  const below = 4.5 * 90
  const { height, tail } = pathScrollSize(visible, below)
  expect(height).toBeGreaterThanOrEqual(visible)
  expect(tail + 150).toBeGreaterThanOrEqual(228)
  for (const center of [145, 235, 737, 1237]) {
    // В начале 2 технических пикселя, весь список хотя бы на 2 px длиннее окна.
    const length = Math.max(height + 2, 2 + center + below + tail)
    const start = 2 + Math.max(0, center - Math.round(visible * 0.4))
    expect(length - height - start).toBe(0)
  }
})
