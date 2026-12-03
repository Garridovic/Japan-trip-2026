// Touch gestures for the checklist: on an item, swipe right to show «Editar» and «Borrar»; items and list headers are dragged
// after pressing and holding. List actions are behind «⋯» instead, so a header does not swipe (`swipe: false`).
// A mouse does the same. The first three functions are pure (unit tested); the last one wires a row.

export const HOLD_MS = 350; // press and hold this long to pick a row up
export const SLOP_PX = 8; // a finger may wobble this much and still be a tap or a hold
export const ACTIONS_PX = 152; // width uncovered by the swipe (the two buttons)
const EDGE_PX = 100; // dragging this close to the top or the bottom bar scrolls the page

/** What a movement is: null (still a tap or a hold), 'swipe' (sideways) or 'scroll' (the page takes it). */
export function gestureAxis(dx, dy, slop = SLOP_PX) {
  if (Math.hypot(dx, dy) < slop) return null;
  return Math.abs(dx) > Math.abs(dy) ? 'swipe' : 'scroll';
}

/** Whether a released swipe stays open: past a third of the way when opening, or still past two thirds when closing. */
export const staysOpen = (offset, wasOpen, width = ACTIONS_PX) => offset > width * (wasOpen ? 2 / 3 : 1 / 3);

/** Position a dragged row would take. `boxes` are the rows' {top, height}; `offset` is how far row `from` has moved. */
export function dropIndex(boxes, from, offset) {
  const edge = offset > 0 ? boxes[from].top + boxes[from].height + offset : boxes[from].top + offset;
  let to = from;
  boxes.forEach((box, index) => {
    const middle = box.top + box.height / 2;
    if (index > from && edge > middle) to = Math.max(to, index);
    if (index < from && edge < middle) to = Math.min(to, index);
  });
  return to;
}

const buzz = () => { try { navigator.vibrate?.(10); } catch { /* not on iOS */ } };

/**
 * Wires one row. `row` is the <li>, `front` the part that slides over the buttons.
 * isOpen() / setOpen(bool): the swiped-open state. onDrop(index): the row was dropped somewhere else among its siblings.
 * peers() are those siblings (the row included); onPickUp/onRelease let the caller fold things while dragging.
 */
export function enableRowGestures(row, front, { isOpen, setOpen, onDrop, peers = () => [...row.parentElement.querySelectorAll('.checklist-item.is-swipeable')], onPickUp, onRelease, swipe = true }) {
  let mode = null; // 'pending' | 'swipe' | 'drag'
  let swallowClick = false; // the click that follows a gesture must not tick the item

  front.addEventListener('pointerdown', (down) => {
    if (down.button > 0 || mode) return;
    const wasOpen = isOpen();
    const pointerId = down.pointerId;
    const startX = down.clientX;
    const startY = down.clientY;
    let startScroll = window.scrollY;
    let y = startY;
    let offset = 0;
    let frame = 0;
    let drag = null; // { rows, boxes, from, to }
    swallowClick = false;
    mode = 'pending';

    const paint = () => {
      const { rows, boxes, from } = drag;
      const last = boxes[boxes.length - 1];
      const min = boxes[0].top - boxes[from].top;
      const max = last.top + last.height - boxes[from].top - boxes[from].height;
      const moved = Math.max(min, Math.min(max, y - startY + window.scrollY - startScroll));
      row.style.transform = `translateY(${moved}px)`;
      drag.to = dropIndex(boxes, from, moved);
      rows.forEach((node, index) => {
        if (index === from) return;
        const shift = index > from && index <= drag.to ? -boxes[from].height : index < from && index >= drag.to ? boxes[from].height : 0;
        node.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const autoScroll = () => {
      const speed = y < EDGE_PX ? -8 : y > window.innerHeight - EDGE_PX ? 8 : 0;
      if (speed) { window.scrollBy({ top: speed, behavior: 'instant' }); paint(); }
      frame = requestAnimationFrame(autoScroll);
    };
    const pickUp = () => {
      if (wasOpen) return;
      const top = row.getBoundingClientRect().top;
      row.parentElement.classList.add('is-sorting');
      onPickUp?.();
      // Folding moves things: keep the picked row under the finger.
      window.scrollBy({ top: row.getBoundingClientRect().top - top, behavior: 'instant' });
      startScroll = window.scrollY;
      const rows = peers();
      const boxes = rows.map((node) => { const box = node.getBoundingClientRect(); return { top: box.top, height: box.height }; });
      const from = rows.indexOf(row);
      mode = 'drag';
      swallowClick = true;
      drag = { rows, boxes, from, to: from };
      row.classList.add('is-dragging');
      buzz();
    };
    const hold = setTimeout(pickUp, HOLD_MS);

    const move = (event) => {
      if (event.pointerId !== pointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      y = event.clientY;
      if (mode === 'pending') {
        const axis = gestureAxis(dx, dy);
        if (!axis) return;
        clearTimeout(hold);
        if (axis === 'scroll') { end(event); return; }
        if (!swipe) { swallowClick = true; end(event); return; } // a sideways slip is not a tap either
        mode = 'swipe';
        swallowClick = true;
        row.classList.add('is-swiping');
      }
      if (mode === 'swipe') {
        offset = Math.max(0, Math.min(ACTIONS_PX, (wasOpen ? ACTIONS_PX : 0) + dx));
        front.style.transform = `translateX(${offset}px)`;
        return;
      }
      paint();
      frame ||= requestAnimationFrame(autoScroll); // only once the finger moves: holding near an edge does nothing
    };
    const end = (event) => {
      if (event.pointerId !== pointerId) return;
      clearTimeout(hold);
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      const finished = mode;
      mode = null;
      front.style.transform = '';
      row.classList.remove('is-swiping');
      if (finished === 'swipe') setOpen(event.type === 'pointerup' ? staysOpen(offset, wasOpen) : wasOpen);
      if (finished === 'drag') {
        drag.rows.forEach((node) => { node.style.transform = ''; });
        row.parentElement.classList.remove('is-sorting');
        row.classList.remove('is-dragging');
        onRelease?.();
        if (event.type === 'pointerup' && drag.to !== drag.from) { buzz(); onDrop(drag.to); }
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });

  // While a row is picked up or swiped, the finger must not scroll the page (iOS only listens to this on touchmove).
  front.addEventListener('touchmove', (event) => { if ((mode === 'drag' || mode === 'swipe') && event.cancelable) event.preventDefault(); }, { passive: false });
  front.addEventListener('contextmenu', (event) => event.preventDefault()); // the long press is ours
  front.addEventListener('click', (event) => {
    if (!swallowClick && !isOpen()) return;
    event.preventDefault();
    event.stopPropagation();
    if (!swallowClick) setOpen(false); // a tap on an open row only closes it
    swallowClick = false;
  }, true);
}
