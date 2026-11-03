import { expect, test } from 'vitest';
import { MAX_ZOOM, pinched, zoomedAt } from './view';

test('zooming keeps the canvas position under the pointer where it is', () => {
  const view = { x: 100, y: 50, zoom: 1 };
  const zoomed = zoomedAt(view, 2, { x: 300, y: 250 });
  expect(zoomed).toEqual({ x: -100, y: -150, zoom: 2 });
  // (200, 200) on the canvas was at (300, 250), and still is.
  expect({ x: 200 * zoomed.zoom + zoomed.x, y: 200 * zoomed.zoom + zoomed.y }).toEqual({ x: 300, y: 250 });
  expect(zoomedAt(view, 10, { x: 0, y: 0 }).zoom).toBe(MAX_ZOOM);
});

test('two fingers moving apart zoom in round their middle, and moving together pan', () => {
  const view = { x: 0, y: 0, zoom: 1 };
  const apart = pinched(view, [{ x: 90, y: 100 }, { x: 110, y: 100 }], [{ x: 80, y: 100 }, { x: 120, y: 100 }]);
  expect(apart).toEqual({ x: -100, y: -100, zoom: 2 });
  const together = pinched(view, [{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 30, y: 20 }, { x: 40, y: 20 }]);
  expect(together).toEqual({ x: 30, y: 20, zoom: 1 });
});
