import { expect, test } from 'vitest';
import { MAX_ZOOM, pinched, toolbarPlace, zoomedAt } from './view';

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

test('a toolbar goes under its point, or above it at the bottom, and stays inside the area', () => {
  const area = { left: 0, top: 0, right: 400, bottom: 300 };
  const size = { width: 100, height: 30 };
  // Centred, 12 pixels under the point.
  expect(toolbarPlace({ x: 200, y: 100 }, size, area)).toEqual({ x: 150, y: 112 });
  // Near the right edge it moves in, 8 pixels from it; near the left, likewise.
  expect(toolbarPlace({ x: 390, y: 100 }, size, area)).toEqual({ x: 292, y: 112 });
  expect(toolbarPlace({ x: 10, y: 100 }, size, area)).toEqual({ x: 8, y: 112 });
  // Without room under the point, it goes above it.
  expect(toolbarPlace({ x: 200, y: 280 }, size, area)).toEqual({ x: 150, y: 238 });
  // A point off the top keeps it in, and one too wide for the area starts at its left.
  expect(toolbarPlace({ x: 200, y: -50 }, size, area)).toEqual({ x: 150, y: 8 });
  expect(toolbarPlace({ x: 200, y: 100 }, { width: 500, height: 30 }, area)).toEqual({ x: 8, y: 112 });
});
