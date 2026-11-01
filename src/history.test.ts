import { expect, test } from 'vitest';
import { change, redo, startHistory, undo } from './history';

test('Undo goes back a step and Redo forward again; a new change drops what Redo had', () => {
  let history = startHistory('a');
  history = change(history, 'b');
  history = change(history, 'c');
  history = undo(history);
  expect(history.present).toBe('b');
  history = undo(history);
  expect(history.present).toBe('a');
  // Nothing before the start.
  expect(undo(history)).toBe(history);
  history = redo(history);
  expect(history.present).toBe('b');
  history = change(history, 'x');
  expect(history.future).toEqual([]);
  expect(redo(history)).toBe(history);
  expect(undo(history).present).toBe('b');
});

test('changes in the same group are one step, and the same state again is no step', () => {
  const visit = {};
  let history = startHistory('');
  history = change(history, 'h', visit);
  history = change(history, 'hi', visit);
  history = change(history, 'hi!', visit);
  expect(undo(history).present).toBe('');

  // Another group, or a change outside one, starts a new step; so does a change after Undo.
  history = change(history, 'hi!?', {});
  history = change(history, 'hi!?.');
  history = change(history, 'hi!?..');
  history = change(history, 'hi!?..', visit);
  expect(history.past).toEqual(['', 'hi!', 'hi!?', 'hi!?.']);
  history = change(undo(change(history, 'a', visit)), 'b', visit);
  expect(history.past.at(-1)).toBe('hi!?..');
});

test('Undo keeps the last 200 changes', () => {
  let history = startHistory(0);
  for (let n = 1; n <= 250; n++) history = change(history, n);
  expect(history.past).toHaveLength(200);
  expect(history.past[0]).toBe(50);
});
