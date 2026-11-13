import type { Point } from '../parts/types';
import type { Rect } from './layout';
import type { Side } from './pins';

// The cheapest path of straight lines, across and up and down, from one point to another that keeps out of
// rectangles: an A* search over the grid of lines through the ends, the rectangles' edges and any lines asked for.
// As the rectangles' edges are grid lines, each step between two neighbouring grid points is either all inside a
// rectangle or all outside it, so a path may run along an edge but never through one.

/** What cheapestPath looks for. */
export interface PathSearch {
  /** Where the path starts, and the way it's going as it gets there. */
  start: Point;
  startSide: Side;
  /** Where it ends, and the way it goes on from there: arriving going across that costs a bend, and going back, two. */
  goal: Point;
  goalSide: Side;
  /** What the path keeps out of: it may run along their edges, but not inside them. */
  keepOut: readonly Rect[];
  /** More lines the path may run along, up and down (at these x) and across (at these y). */
  xs: readonly number[];
  ys: readonly number[];
  /** What each bend costs, as a length of path. */
  bend: number;
  /**
   * What a line costs besides its length, between two neighbouring grid points: `vertical` lines at `at` (their x) from
   * `from` to `to` (their y, from lower to higher), the others the other way round.
   */
  extra: (vertical: boolean, at: number, from: number, to: number) => number;
}

/** The four ways a path goes, in the grid's order: right (x up), down (y up), left and up. */
const SIDES: readonly Side[] = ['right', 'down', 'left', 'up'];
const STEPS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;

/** Coordinates to a hundredth of a pixel, so the same line from two places is one grid line. */
function key(value: number): number {
  return Math.round(value * 100) / 100;
}

function lines(values: readonly number[]): number[] {
  return [...new Set(values.map(key))].sort((a, b) => a - b);
}

/**
 * The points the cheapest path passes, from `start` to `goal`, with a point at each grid line it crosses: its cost is
 * its length, `bend` for each bend (counting the ones at its ends, from `startSide` and into `goalSide`) and `extra`
 * for each line. Null if there's no way, or either end is inside something it keeps out of.
 */
export function cheapestPath(search: PathSearch): Point[] | null {
  const { start, goal, keepOut, bend, extra } = search;
  const xs = lines([start.x, goal.x, ...search.xs, ...keepOut.flatMap((rect) => [rect.x, rect.x + rect.width])]);
  const ys = lines([start.y, goal.y, ...search.ys, ...keepOut.flatMap((rect) => [rect.y, rect.y + rect.height])]);
  const [nx, ny] = [xs.length, ys.length];
  const column = new Map(xs.map((x, i) => [x, i]));
  const row = new Map(ys.map((y, j) => [y, j]));

  // Grid points inside something, and lines from each grid point to the next one right (across) or down (downward)
  // that run inside something.
  const inside = new Uint8Array(nx * ny);
  const across = new Uint8Array(nx * ny);
  const downward = new Uint8Array(nx * ny);
  for (const rect of keepOut) {
    const [i0, i1] = [column.get(key(rect.x))!, column.get(key(rect.x + rect.width))!];
    const [j0, j1] = [row.get(key(rect.y))!, row.get(key(rect.y + rect.height))!];
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const n = j * nx + i;
        const [inX, inY] = [i > i0 && i < i1, j > j0 && j < j1];
        if (inX && inY) inside[n] = 1;
        if (inY && i < i1) across[n] = 1;
        if (inX && j < j1) downward[n] = 1;
      }
    }
  }
  const startNode = row.get(key(start.y))! * nx + column.get(key(start.x))!;
  const goalNode = row.get(key(goal.y))! * nx + column.get(key(goal.x))!;
  if (inside[startNode] || inside[goalNode]) return null;

  // States are a grid point and the way the path was going as it got there; one more is the goal, reached.
  const done = nx * ny * 4;
  const cost = new Float64Array(done + 1).fill(Infinity);
  const previous = new Int32Array(done + 1).fill(-1);
  const queue = new Queue();
  const [gx, gy] = [xs[goalNode % nx], ys[Math.floor(goalNode / nx)]];
  const estimate = (n: number) => Math.abs(xs[n % nx] - gx) + Math.abs(ys[Math.floor(n / nx)] - gy);
  const reach = (state: number, total: number, from: number) => {
    if (total >= cost[state]) return;
    cost[state] = total;
    previous[state] = from;
    queue.push(state, total + (state === done ? 0 : estimate(state >> 2)));
  };
  const first = startNode * 4 + SIDES.indexOf(search.startSide);
  cost[first] = 0;
  queue.push(first, estimate(startNode));
  const into = SIDES.indexOf(search.goalSide);

  while (queue.size) {
    const [state, priority] = queue.pop();
    if (state === done) break;
    const node = state >> 2;
    if (priority > cost[state] + estimate(node) + 1e-9) continue;
    const way = state & 3;
    if (node === goalNode) {
      const turns = way === into ? 0 : way === (into + 2) % 4 ? 2 : 1;
      reach(done, cost[state] + turns * bend, state);
    }
    const [i, j] = [node % nx, Math.floor(node / nx)];
    for (const next of [way, (way + 1) % 4, (way + 3) % 4]) {
      const [ni, nj] = [i + STEPS[next][0], j + STEPS[next][1]];
      if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
      const to = nj * nx + ni;
      const blocked = next === 0 ? across[node] : next === 2 ? across[to] : next === 1 ? downward[node] : downward[to];
      if (blocked || inside[to]) continue;
      const vertical = next % 2 === 1;
      const [from, until] = vertical ? [Math.min(j, nj), Math.max(j, nj)] : [Math.min(i, ni), Math.max(i, ni)];
      const length = vertical ? ys[until] - ys[from] : xs[until] - xs[from];
      const line = vertical ? extra(true, xs[i], ys[from], ys[until]) : extra(false, ys[j], xs[from], xs[until]);
      reach(to * 4 + next, cost[state] + length + line + (next === way ? 0 : bend), state);
    }
  }
  if (previous[done] < 0) return null;
  const points: Point[] = [];
  for (let state = previous[done]; state >= 0; state = previous[state]) {
    const node = state >> 2;
    points.push({ x: xs[node % nx], y: ys[Math.floor(node / nx)] });
  }
  return points.reverse();
}

/** States by priority, lowest first: a binary heap. */
class Queue {
  private readonly states: number[] = [];
  private readonly priorities: number[] = [];

  get size(): number {
    return this.states.length;
  }

  push(state: number, priority: number): void {
    const { states, priorities } = this;
    let at = states.length;
    states.push(state);
    priorities.push(priority);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (priorities[parent] <= priority) break;
      states[at] = states[parent];
      priorities[at] = priorities[parent];
      at = parent;
    }
    states[at] = state;
    priorities[at] = priority;
  }

  pop(): [state: number, priority: number] {
    const { states, priorities } = this;
    const top: [number, number] = [states[0], priorities[0]];
    const [state, priority] = [states.pop()!, priorities.pop()!];
    if (states.length) {
      let at = 0;
      for (;;) {
        const [left, right] = [2 * at + 1, 2 * at + 2];
        let smallest = at;
        let least = priority;
        if (left < states.length && priorities[left] < least) [smallest, least] = [left, priorities[left]];
        if (right < states.length && priorities[right] < least) smallest = right;
        if (smallest === at) break;
        states[at] = states[smallest];
        priorities[at] = priorities[smallest];
        at = smallest;
      }
      states[at] = state;
      priorities[at] = priority;
    }
    return top;
  }
}
