import { expect, test } from 'vitest';
import { RateLimiter } from './rateLimit.ts';

test('an address compiles `burst` programs at once, then waits for the bucket to refill', () => {
  const limiter = new RateLimiter(20, 3);
  for (let i = 0; i < 3; i++) expect(limiter.take('a', 0)).toBe(0);
  // 20 a minute is one every 3 s.
  expect(limiter.take('a', 0)).toBe(3);
  expect(limiter.take('a', 2000)).toBe(1);
  expect(limiter.take('a', 3000)).toBe(0);
  expect(limiter.take('a', 3000)).toBe(3);
  // Other addresses have buckets of their own.
  expect(limiter.take('b', 3000)).toBe(0);
});

test('a bucket fills up to `burst` and no more', () => {
  const limiter = new RateLimiter(60, 2);
  limiter.take('a', 0);
  limiter.take('a', 0);
  expect(limiter.take('a', 600_000)).toBe(0);
  expect(limiter.take('a', 600_000)).toBe(0);
  expect(limiter.take('a', 600_000)).toBe(1);
});

test('addresses with a full bucket are forgotten once there are many', () => {
  const limiter = new RateLimiter(60, 5);
  for (let i = 0; i <= 1000; i++) limiter.take(`address ${i}`, 0);
  // A minute later every bucket is full again, so the next take forgets them all but its own.
  limiter.take('late', 60_000);
  expect((limiter as unknown as { buckets: Map<string, unknown> }).buckets.size).toBe(1);
});
