import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attachMouseHorizontalScroll, resolveHorizontalWheelDelta } from '../lib/client/ui/mouse-scroll.js'

function createFakeTarget() {
  const listeners = new Map()
  return {
    listeners,
    addEventListener(type, fn) {
      let set = listeners.get(type)
      if (!set) { set = new Set(); listeners.set(type, set) }
      set.add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type, event) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event)
    },
  }
}

test('resolveHorizontalWheelDelta handles pixel, line, page modes and respects guards', () => {
  const base = { shiftKey: true, ctrlKey: false, metaKey: false, deltaX: 0, deltaY: 100, deltaMode: 0 }
  assert.equal(resolveHorizontalWheelDelta(base, 400, 900), 100)
  assert.equal(resolveHorizontalWheelDelta({ ...base, deltaY: 3, deltaMode: 1 }, 400, 900), 60)
  assert.equal(resolveHorizontalWheelDelta({ ...base, deltaY: 1, deltaMode: 2 }, 400, 900), 340)

  // Guards: no Shift, zoom modifier, no overflow, zero deltaY, or native deltaX dominates.
  assert.equal(resolveHorizontalWheelDelta({ ...base, shiftKey: false }, 400, 900), null)
  assert.equal(resolveHorizontalWheelDelta({ ...base, ctrlKey: true }, 400, 900), null)
  assert.equal(resolveHorizontalWheelDelta({ ...base, metaKey: true }, 400, 900), null)
  assert.equal(resolveHorizontalWheelDelta(base, 900, 900), null)
  assert.equal(resolveHorizontalWheelDelta({ ...base, deltaY: 0 }, 400, 900), null)
  assert.equal(resolveHorizontalWheelDelta({ ...base, deltaX: 120, deltaY: 20 }, 400, 900), null)
})

test('attachMouseHorizontalScroll supports Shift+wheel, middle-drag pan, anchor bypass, and cleanup', () => {
  const win = createFakeTarget()
  const el = {
    ...createFakeTarget(),
    ownerDocument: { defaultView: win },
    clientWidth: 300,
    scrollWidth: 900,
    clientHeight: 200,
    scrollHeight: 400,
    scrollLeft: 0,
    scrollTop: 0,
    dataset: {},
  }

  const detach = attachMouseHorizontalScroll(el)

  // Shift + wheel scrolls horizontally and calls preventDefault.
  let prevented = false
  el.dispatch('wheel', {
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    deltaX: 0,
    deltaY: 120,
    deltaMode: 0,
    preventDefault() { prevented = true },
  })
  assert.equal(prevented, true)
  assert.equal(el.scrollLeft, 120)

  // Middle-click on an anchor link is never intercepted.
  let anchorPrevented = false
  el.dispatch('mousedown', {
    button: 1,
    target: { closest: sel => sel === 'a[href]' ? {} : null },
    preventDefault() { anchorPrevented = true },
  })
  assert.equal(anchorPrevented, false)
  assert.equal(el.dataset.dsbPanning, undefined)

  // Middle-button drag pans both axes and sets data-dsb-panning.
  let panPrevented = false
  el.dispatch('mousedown', {
    button: 1,
    clientX: 200,
    clientY: 100,
    target: { closest: () => null },
    preventDefault() { panPrevented = true },
  })
  assert.equal(panPrevented, true)
  assert.equal(el.dataset.dsbPanning, 'true')

  win.dispatch('mousemove', { clientX: 140, clientY: 70 })
  assert.equal(el.scrollLeft, 180)
  assert.equal(el.scrollTop, 30)

  win.dispatch('mouseup', {})
  assert.equal(el.dataset.dsbPanning, undefined)
  assert.equal(win.listeners.get('mousemove')?.size ?? 0, 0)

  // Disposer clears every listener.
  detach()
  assert.equal(el.listeners.get('wheel')?.size ?? 0, 0)
  assert.equal(el.listeners.get('mousedown')?.size ?? 0, 0)
  assert.equal(el.listeners.get('auxclick')?.size ?? 0, 0)
})
