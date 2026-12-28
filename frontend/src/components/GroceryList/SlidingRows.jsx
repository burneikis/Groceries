import { Component, createRef } from 'react'
import { prefersReducedMotion } from '../../utils/motion'

const SLIDE_MS = 420
/** Eases in as well as out, so a long slide doesn't leap on its first frame. */
const SLIDE_EASING = 'cubic-bezier(0.35, 0, 0.15, 1)'

/** The vertical offset an animation or drag is adding to a row right now. */
const currentOffset = (row) => {
  const { transform } = getComputedStyle(row)
  return !transform || transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42
}

/** Did an item that was already here get ticked or unticked? */
const tickChanged = (before, after) => {
  const ticked = new Map(before.map((i) => [i.id, !!i.checked]))
  return after.some((i) => ticked.has(i.id) && ticked.get(i.id) !== !!i.checked)
}

/**
 * The rows of one aisle. When an item is ticked or unticked, every row slides
 * from where it was on screen to its new place, instead of jumping there.
 *
 * Rows are found by their `data-item-id`. A row that has to change course
 * mid-slide (another tick, or a change from another phone) carries on from
 * where it is.
 *
 * A class because the rows must be measured just before React moves them, and
 * getSnapshotBeforeUpdate has no hook equivalent.
 *
 * @param {{items: object[], paused?: boolean, children: any}} props
 *   `paused` leaves the rows alone while the drag library is moving them.
 */
export default class SlidingRows extends Component {
  container = createRef()
  /** Slides in progress, by row id. */
  slides = new Map()

  /** Each row's resting place in the block, and how far off it is right now. */
  measure() {
    const origin = this.container.current.getBoundingClientRect().top
    const rows = new Map()
    for (const row of this.container.current.querySelectorAll('[data-item-id]')) {
      const offset = currentOffset(row)
      const top = row.getBoundingClientRect().top - origin - offset
      rows.set(row.dataset.itemId, { row, top, offset })
    }
    return rows
  }

  getSnapshotBeforeUpdate(prev) {
    const { items, paused } = this.props
    if (paused || prev.items === items) return null
    if (this.slides.size === 0 && !tickChanged(prev.items, items)) return null
    return this.measure()
  }

  componentDidUpdate(prev, _state, before) {
    if (!before || prefersReducedMotion()) return

    const startsSlide = tickChanged(prev.items, this.props.items)
    const wasTicked = new Map(prev.items.map((i) => [String(i.id), !!i.checked]))
    const isTicked = new Map(this.props.items.map((i) => [String(i.id), !!i.checked]))

    for (const [id, { row, top }] of this.measure()) {
      const old = before.get(id)
      const sliding = this.slides.get(id)
      if (!old || (!startsSlide && !sliding)) continue
      if (Math.abs(top - old.top) < 0.5) continue // same resting place

      // The row being ticked passes over the others.
      const onTop = wasTicked.get(id) !== isTicked.get(id) || sliding?.onTop
      sliding?.animation.cancel()
      this.slide(id, row, old.top + old.offset - top, onTop)
    }
  }

  slide(id, row, from, onTop) {
    const zIndex = onTop ? 1 : 0
    const animation = row.animate(
      [
        { transform: `translateY(${from}px)`, zIndex },
        { transform: 'translateY(0)', zIndex },
      ],
      { duration: SLIDE_MS, easing: SLIDE_EASING }
    )
    this.slides.set(id, { animation, onTop })
    animation.onfinish = () => {
      if (this.slides.get(id)?.animation === animation) this.slides.delete(id)
    }
  }

  render() {
    return (
      <div ref={this.container} className="-mx-2 px-2">
        {this.props.children}
      </div>
    )
  }
}
