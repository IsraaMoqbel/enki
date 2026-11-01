// Undo and redo: the states a value has had, as plain functions of an immutable History, so React state can hold it.

export interface History<T> {
  /** Earlier states, oldest first. */
  past: T[];
  present: T;
  /** States that Redo goes back to, the next first. */
  future: T[];
  /** What the present state's change was grouped by (see change), or null. */
  group: unknown;
}

/** How many changes Undo can go back. */
const LIMIT = 200;

export function startHistory<T>(present: T): History<T> {
  return { past: [], present, future: [], group: null };
}

/**
 * Makes `next` the present state. A change in the same `group` as the change before it joins it as one step, so that
 * Undo takes back everything typed in a field at once.
 */
export function change<T>(history: History<T>, next: T, group?: unknown): History<T> {
  if (next === history.present) return history;
  const joins = group !== undefined && group === history.group;
  return {
    past: joins ? history.past : [...history.past, history.present].slice(-LIMIT),
    present: next,
    future: [],
    group: group ?? null,
  };
}

export function undo<T>(history: History<T>): History<T> {
  if (!history.past.length) return history;
  return {
    past: history.past.slice(0, -1),
    present: history.past.at(-1)!,
    future: [history.present, ...history.future],
    group: null,
  };
}

export function redo<T>(history: History<T>): History<T> {
  if (!history.future.length) return history;
  return {
    past: [...history.past, history.present],
    present: history.future[0],
    future: history.future.slice(1),
    group: null,
  };
}

// The field being edited groups changes: everything typed in a field (or set with a menu or slider), from when it gets
// focus until it loses it, is one step. A name change is followed, as its field loses focus, by renaming what uses the
// name; that rename joins the typing, so one Undo takes back both.
let focused: { element: Element; visit: object } | null = null;
let leaving: { element: Element; visit: object } | null = null;

/**
 * Keeps track of the field with focus, and of the field losing it while its focusout event goes round: from the
 * window, where it starts, to the window again, where it ends, past React's onBlur handlers. Call once, in the browser.
 */
export function watchEditing(): () => void {
  const onFocusIn = (event: FocusEvent) => {
    focused = { element: event.target as Element, visit: {} };
  };
  const onLeaving = (event: FocusEvent) => {
    leaving = focused?.element === event.target ? focused : null;
  };
  const onLeft = () => {
    leaving = null;
  };
  window.addEventListener('focusin', onFocusIn, true);
  window.addEventListener('focusout', onLeaving, true);
  window.addEventListener('focusout', onLeft);
  return () => {
    window.removeEventListener('focusin', onFocusIn, true);
    window.removeEventListener('focusout', onLeaving, true);
    window.removeEventListener('focusout', onLeft);
  };
}

/** The visit to a text field, menu or slider that a change is being made in, as a group for change(), or undefined. */
export function editingGroup(): object | undefined {
  const visit = leaving ?? (focused?.element === document.activeElement ? focused : null);
  const element = visit?.element;
  const editing = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement;
  return editing ? visit!.visit : undefined;
}
