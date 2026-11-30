/**
 * Rectangle arithmetic. Layouts are computed as nested splits so components
 * never need to know the screen size.
 *
 * @module @coridis/tui-render/layout
 */

/** A rectangular region in cell coordinates. */
export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Insets for {@link inset}. */
export interface Insets {
  readonly top?: number
  readonly right?: number
  readonly bottom?: number
  readonly left?: number
}

/** Build a rectangle, clamping negative sizes to zero. */
export function rect(x: number, y: number, width: number, height: number): Rect {
  return {
    x: Math.max(0, Math.floor(x)),
    y: Math.max(0, Math.floor(y)),
    width: Math.max(0, Math.floor(width)),
    height: Math.max(0, Math.floor(height)),
  }
}

/** Shrink a rectangle by a number or per-side insets. */
export function inset(rect: Rect, insets: number | Insets): Rect {
  const values = typeof insets === 'number'
    ? { top: insets, right: insets, bottom: insets, left: insets }
    : insets
  const top = values.top ?? 0
  const right = values.right ?? 0
  const bottom = values.bottom ?? 0
  const left = values.left ?? 0
  return {
    x: rect.x + left,
    y: rect.y + top,
    width: Math.max(0, rect.width - left - right),
    height: Math.max(0, rect.height - top - bottom),
  }
}

/** Split a rectangle into rows; `'fill'` rows share what is left. */
export function splitRows(rect: Rect, heights: readonly (number | 'fill')[]): Rect[] {
  return splitAxis(rect, heights, 'height')
}

/** Split a rectangle into columns; `'fill'` columns share what is left. */
export function splitColumns(rect: Rect, widths: readonly (number | 'fill')[]): Rect[] {
  return splitAxis(rect, widths, 'width')
}

function splitAxis(rect: Rect, sizes: readonly (number | 'fill')[], axis: 'width' | 'height'): Rect[] {
  const total = rect[axis]
  const fixed = sizes.reduce<number>((sum, size) => sum + (size === 'fill' ? 0 : size), 0)
  const fillCount = sizes.filter(size => size === 'fill').length
  const leftover = Math.max(0, total - fixed)
  const fillSize = fillCount === 0 ? 0 : Math.floor(leftover / fillCount)
  const remainder = fillCount === 0 ? 0 : leftover - fillSize * fillCount

  let offset = axis === 'width' ? rect.x : rect.y
  let fillsSeen = 0

  return sizes.map(size => {
    let extent: number
    if (size === 'fill') {
      fillsSeen++
      extent = fillSize + (fillsSeen === fillCount ? remainder : 0)
    } else {
      extent = Math.max(0, size)
    }
    const out: Rect = axis === 'width'
      ? { x: offset, y: rect.y, width: extent, height: rect.height }
      : { x: rect.x, y: offset, width: rect.width, height: extent }
    offset += extent
    return out
  })
}

/** Center a fixed-size rectangle inside another. */
export function centerRect(outer: Rect, width: number, height: number): Rect {
  const w = Math.min(width, outer.width)
  const h = Math.min(height, outer.height)
  return rect(
    outer.x + Math.floor((outer.width - w) / 2),
    outer.y + Math.floor((outer.height - h) / 2),
    w,
    h,
  )
}
