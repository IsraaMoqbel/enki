import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { BlockType, ListKey } from './model';

/** What's being dragged: a new block from the palette, or a block already in the flowchart. */
export type DragPayload = { kind: 'new'; type: BlockType; partId?: string } | { kind: 'move'; id: string };

export interface DragState {
  payload: DragPayload;
  label: string;
  x: number;
  y: number;
  /** The drop slot under the pointer, as "<list>#<index>", if dropping is allowed there. */
  over: string | null;
}

// The pointer must move this far before a press becomes a drag, so clicks still work.
const DRAG_THRESHOLD = 6;
// Within this many pixels of the top or bottom of what scrolls the flowchart, it scrolls, up to this many pixels a
// frame at the edge.
const SCROLL_EDGE = 60;
const SCROLL_SPEED = 18;

/**
 * How far to scroll this frame with the pointer at `y`: up near `top`, down near `bottom` (the edges of what scrolls,
 * in the window), else 0.
 */
function scrollStep(y: number, top: number, bottom: number): number {
  const [fromTop, fromBottom] = [y - top, bottom - y];
  const into = fromTop < SCROLL_EDGE ? fromTop - SCROLL_EDGE : fromBottom < SCROLL_EDGE ? SCROLL_EDGE - fromBottom : 0;
  return Math.round((Math.max(-1, Math.min(1, into / SCROLL_EDGE)) || 0) * SCROLL_SPEED);
}

/** What scrolls `element` up and down: the nearest box round it that scrolls, or else the page (null). */
function scrollerOf(element: Element): HTMLElement | null {
  for (let box = element.parentElement; box && box !== document.body; box = box.parentElement) {
    const { overflowY } = getComputedStyle(box);
    if ((overflowY === 'auto' || overflowY === 'scroll') && box.scrollHeight > box.clientHeight) return box;
  }
  return null;
}

/**
 * Drag and drop with pointer events, so it works with a mouse, a trackpad or a touchscreen. Drop targets are
 * elements with a data-slot="<list>#<index>" attribute, and blocks with a data-place="<list>#<index>" attribute:
 * dropping on a block puts the new one before it or after it, whichever half the pointer is in. Dragging near the
 * top or bottom of what scrolls the flowchart (the page, or its side of the window) scrolls it.
 */
export function useBlockDrag(
  canDrop: (payload: DragPayload, list: ListKey) => boolean,
  onDrop: (payload: DragPayload, list: ListKey, index: number) => void,
) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const latest = useRef({ canDrop, onDrop });
  useEffect(() => {
    latest.current = { canDrop, onDrop };
  });

  const start = useCallback((event: ReactPointerEvent, payload: DragPayload, label: string) => {
    const control = (event.target as Element).closest('input, select, textarea, button');
    if (event.button !== 0 || (control && control !== event.currentTarget)) return;
    const origin = { x: event.clientX, y: event.clientY };
    let dragging = false;
    let pointer = origin;
    let frame = 0;

    const slotAt = (x: number, y: number): string | null => {
      const element = document.elementFromPoint(x, y);
      let slot = element?.closest<HTMLElement>('[data-slot]')?.dataset.slot;
      const block = element?.closest<HTMLElement>('[data-place]');
      if (!slot && block) {
        const [list, index] = block.dataset.place!.split('#');
        const { top, height } = block.getBoundingClientRect();
        slot = `${list}#${Number(index) + (y > top + height / 2 ? 1 : 0)}`;
      }
      return slot && latest.current.canDrop(payload, slot.split('#')[0]) ? slot : null;
    };
    // Each frame of a drag, what scrolls the flowchart (its side of the window, or the page) scrolls if the pointer is
    // near its top or bottom, and what's under the pointer moves.
    const scroller = scrollerOf(event.currentTarget as Element);
    const scroll = () => {
      const area = scroller?.getBoundingClientRect();
      const [top, bottom] = [Math.max(area?.top ?? 0, 0), Math.min(area?.bottom ?? Infinity, window.innerHeight)];
      const step = scrollStep(pointer.y, top, bottom);
      if (step) {
        (scroller ?? window).scrollBy(0, step);
        setDrag((now) => now && { ...now, over: slotAt(pointer.x, pointer.y) });
      }
      frame = requestAnimationFrame(scroll);
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < DRAG_THRESHOLD) return;
      if (!dragging) frame = requestAnimationFrame(scroll);
      dragging = true;
      pointer = { x: e.clientX, y: e.clientY };
      setDrag({ payload, label, x: e.clientX, y: e.clientY, over: slotAt(e.clientX, e.clientY) });
    };
    const onEnd = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      if (!dragging) return;
      const slot = e.type === 'pointerup' ? slotAt(e.clientX, e.clientY) : null;
      setDrag(null);
      if (slot) {
        const [list, index] = slot.split('#');
        latest.current.onDrop(payload, list, Number(index));
      }
      // The click that ends a drag shouldn't also select or add a block.
      const swallow = (click: MouseEvent) => click.stopPropagation();
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }, []);

  return { drag, start };
}
