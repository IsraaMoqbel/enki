import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CompileQueue } from './compileQueue.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A compile that finishes when its `finish` is called, giving `name`. */
function compile(name: string) {
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const run = vi.fn(async () => {
    await finished;
    return name;
  });
  return { run, finish };
}

test('compiles past the slots wait their turn, first come first served', async () => {
  const queue = new CompileQueue(2, 30_000, 10);
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(compile);
  const results = [a, b, c, d].map(({ run }) => queue.run(run));
  await vi.advanceTimersByTimeAsync(0);
  expect([a, b, c, d].map(({ run }) => run.mock.calls.length)).toEqual([1, 1, 0, 0]);
  expect(queue.waitingCount).toBe(2);

  b.finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(c.run).toHaveBeenCalled();
  expect(d.run).not.toHaveBeenCalled();

  a.finish();
  c.finish();
  d.finish();
  expect(await Promise.all(results)).toEqual(['a', 'b', 'c', 'd']);
  expect(queue.waitingCount).toBe(0);
});

test('a compile that waits too long gives null without running', async () => {
  const queue = new CompileQueue(1, 30_000, 10);
  const a = compile('a');
  const b = compile('b');
  queue.run(a.run);
  const waited = queue.run(b.run);
  await vi.advanceTimersByTimeAsync(29_999);
  expect(queue.waitingCount).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(await waited).toBeNull();
  expect(b.run).not.toHaveBeenCalled();
  expect(queue.waitingCount).toBe(0);

  // Its place isn't kept: the slot goes free when the first compile finishes.
  a.finish();
  await vi.advanceTimersByTimeAsync(0);
  const c = compile('c');
  const ran = queue.run(c.run);
  c.finish();
  expect(await ran).toBe('c');
});

test('past `maxWaiting` waiting, a compile gives null at once', async () => {
  const queue = new CompileQueue(1, 30_000, 2);
  for (const name of ['a', 'b', 'c']) queue.run(compile(name).run);
  const d = compile('d');
  expect(await queue.run(d.run)).toBeNull();
  expect(d.run).not.toHaveBeenCalled();
  expect(queue.waitingCount).toBe(2);
});

test('a client that goes away gives its place back', async () => {
  const queue = new CompileQueue(1, 30_000, 10);
  const [a, b, c] = ['a', 'b', 'c'].map(compile);
  queue.run(a.run);
  const gone = new AbortController();
  const left = queue.run(b.run, gone.signal);
  const stayed = queue.run(c.run);
  gone.abort();
  expect(await left).toBeNull();
  expect(queue.waitingCount).toBe(1);

  a.finish();
  c.finish();
  expect(await stayed).toBe('c');
  expect(b.run).not.toHaveBeenCalled();
  // Already gone before it asked: not run.
  expect(await queue.run(compile('d').run, gone.signal)).toBeNull();
});

test('a compile that fails frees its slot', async () => {
  const queue = new CompileQueue(1, 30_000, 10);
  await expect(queue.run(() => Promise.reject(new Error('gcc crashed')))).rejects.toThrow('gcc crashed');
  const a = compile('a');
  const ran = queue.run(a.run);
  a.finish();
  expect(await ran).toBe('a');
});
