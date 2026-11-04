/**
 * Lets `slots` compiles run at once. A compile that finds every slot taken waits its turn, for up to `waitMs`, if
 * fewer than `maxWaiting` others are waiting: when a class clicks Run together, their programs compile one after
 * another instead of most being told the compiler is busy.
 */
export class CompileQueue {
  private readonly slots: number;
  private readonly waitMs: number;
  private readonly maxWaiting: number;
  private running = 0;
  /** Compiles waiting for a slot, first come first served. Each is called with true when it gets one. */
  private readonly waiting: ((gotSlot: boolean) => void)[] = [];

  constructor(slots: number, waitMs: number, maxWaiting: number) {
    this.slots = slots;
    this.waitMs = waitMs;
    this.maxWaiting = maxWaiting;
  }

  /** How many compiles are waiting for a slot. */
  get waitingCount(): number {
    return this.waiting.length;
  }

  /**
   * Runs `compile` once a slot is free, and gives what it gives. Gives null without running it if no slot came free
   * in time, too many were already waiting, or `signal` aborted first (the client went away).
   */
  async run<T>(compile: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
    if (!(await this.slot(signal))) return null;
    try {
      return await compile();
    } finally {
      this.release();
    }
  }

  private slot(signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    if (this.running < this.slots) {
      this.running++;
      return Promise.resolve(true);
    }
    if (this.waiting.length >= this.maxWaiting) return Promise.resolve(false);
    return new Promise((resolve) => {
      const done = (gotSlot: boolean) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', giveUp);
        resolve(gotSlot);
      };
      const giveUp = () => {
        this.waiting.splice(this.waiting.indexOf(done), 1);
        done(false);
      };
      const timer = setTimeout(giveUp, this.waitMs);
      signal?.addEventListener('abort', giveUp);
      this.waiting.push(done);
    });
  }

  /** Hands a finished compile's slot to the next one waiting, which keeps `running` as it is, or frees it. */
  private release(): void {
    const next = this.waiting.shift();
    if (next) next(true);
    else this.running--;
  }
}
