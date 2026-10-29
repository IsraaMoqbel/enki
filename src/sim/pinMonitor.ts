import type { Board, PinName } from './board';

// A pin that hasn't risen for this long counts as steady, so a buzzer goes quiet soon after noTone().
const SILENCE_SECONDS = 0.05;

/** Measures a pin's duty cycle and frequency from its level changes, in chip time. */
export class PinMonitor {
  private readonly board: Board;
  private readonly stop: () => void;
  private high: boolean;
  private changedAt: number;
  private windowStart: number;
  private highSeconds = 0;
  private lastRise = Number.NaN;
  private period = 0;

  constructor(board: Board, pin: PinName) {
    this.board = board;
    this.high = board.isHigh(pin);
    this.changedAt = this.windowStart = board.timeSeconds;
    this.stop = board.watch(pin, (high) => this.onChange(high));
  }

  /** Fraction of chip time the pin was high since the last call (or since monitoring began). */
  dutyCycle(): number {
    const now = this.board.timeSeconds;
    const elapsed = now - this.windowStart;
    const highSeconds = this.highSeconds + (this.high ? now - this.changedAt : 0);
    this.windowStart = this.changedAt = now;
    this.highSeconds = 0;
    if (elapsed <= 0) return this.high ? 1 : 0;
    return highSeconds / elapsed;
  }

  /** Frequency of the pin's square wave in Hz, or 0 if it isn't oscillating. */
  frequency(): number {
    const sinceRise = this.board.timeSeconds - this.lastRise;
    const oscillating = this.period > 0 && sinceRise < Math.max(SILENCE_SECONDS, 2 * this.period);
    return oscillating ? 1 / this.period : 0;
  }

  dispose(): void {
    this.stop();
  }

  private onChange(high: boolean) {
    const now = this.board.timeSeconds;
    if (this.high) this.highSeconds += now - this.changedAt;
    if (high) {
      this.period = Number.isNaN(this.lastRise) ? 0 : now - this.lastRise;
      this.lastRise = now;
    }
    this.high = high;
    this.changedAt = now;
  }
}
