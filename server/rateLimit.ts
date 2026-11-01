/**
 * How many programs each client address may compile: up to `burst` at once, then `perMinute`, as a bucket that holds
 * `burst` compiles and refills at `perMinute`. An address whose bucket has filled again is forgotten, so the table
 * holds only the addresses compiling now.
 */
export class RateLimiter {
  private readonly perMinute: number;
  private readonly burst: number;
  private readonly buckets = new Map<string, { compiles: number; at: number }>();

  constructor(perMinute: number, burst: number) {
    this.perMinute = perMinute;
    this.burst = burst;
  }

  /** Takes one compile for `address` at `now` (ms). Gives 0 if it may go ahead, else how many seconds until it may. */
  take(address: string, now = Date.now()): number {
    if (this.buckets.size >= 1000) this.forgetFull(now);
    const bucket = this.buckets.get(address) ?? { compiles: this.burst, at: now };
    bucket.compiles = this.filled(bucket, now);
    bucket.at = now;
    this.buckets.set(address, bucket);
    if (bucket.compiles >= 1) {
      bucket.compiles--;
      return 0;
    }
    // In whole milliseconds first, so a wait of 1000.0000001 ms is 1 s.
    return Math.ceil(Math.round(((1 - bucket.compiles) * 60_000) / this.perMinute) / 1000);
  }

  private filled(bucket: { compiles: number; at: number }, now: number): number {
    return Math.min(this.burst, bucket.compiles + ((now - bucket.at) / 60_000) * this.perMinute);
  }

  private forgetFull(now: number) {
    for (const [address, bucket] of this.buckets) {
      if (this.filled(bucket, now) >= this.burst) this.buckets.delete(address);
    }
  }
}
