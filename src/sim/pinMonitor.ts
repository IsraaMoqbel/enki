import type { Board, PinLevel, PinName } from './board';

// A pin that hasn't become active for this long counts as steady, so a buzzer goes quiet soon after noTone().
const SILENCE_SECONDS = 0.05;
// tone() toggles its pin from an interrupt, which another interrupt (the Leonardo's USB, each millisecond) can delay by
// a few microseconds, so the frequency is the average over this many periods. A period well off that average is a new
// note, and the average starts again from it.
const AVERAGED_PERIODS = 4;
const NEW_NOTE = 0.05;

/**
 * Measures how a pin spends its time at one level (`active`, high unless given), in chip time: the share of time,
 * how often it becomes active, and how long each active pulse lasts.
 */
export class PinMonitor {
  private readonly board: Board;
  private readonly stop: () => void;
  private active: boolean;
  private changedAt: number;
  private windowStart: number;
  private activeSeconds = 0;
  private changesInWindow = 0;
  private lastStart = Number.NaN;
  private starts: number[] = [];
  private period = 0;
  private lastPulse = 0;

  constructor(board: Board, pin: PinName, active: PinLevel = 'high') {
    this.board = board;
    this.active = board.level(pin) === active;
    this.changedAt = this.windowStart = board.timeSeconds;
    this.stop = board.watch(pin, (level) => this.onChange(level === active));
  }

  /**
   * Share of chip time the pin was active since the last call (or since monitoring began). A pin that switched back
   * and forth (PWM) gives its average; a pin that switched at most once gives where it is now, so an LED just turned
   * off shows as off rather than as mostly on.
   */
  dutyCycle(): number {
    const now = this.board.timeSeconds;
    const elapsed = now - this.windowStart;
    const activeSeconds = this.activeSeconds + (this.active ? now - this.changedAt : 0);
    const switching = this.changesInWindow >= 2;
    this.windowStart = this.changedAt = now;
    this.activeSeconds = 0;
    this.changesInWindow = 0;
    if (elapsed <= 0 || !switching) return this.active ? 1 : 0;
    return activeSeconds / elapsed;
  }

  /** Frequency of the pin's square wave in Hz, or 0 if it isn't oscillating. */
  frequency(): number {
    const sinceStart = this.board.timeSeconds - this.lastStart;
    const oscillating = this.period > 0 && sinceStart < Math.max(SILENCE_SECONDS, 2 * this.period);
    return oscillating ? 1 / this.period : 0;
  }

  /** Length in seconds of the most recent complete active pulse, or 0 if there hasn't been one. */
  lastPulseSeconds(): number {
    return this.lastPulse;
  }

  dispose(): void {
    this.stop();
  }

  private onChange(active: boolean) {
    if (active === this.active) return;
    const now = this.board.timeSeconds;
    this.changesInWindow++;
    if (this.active) this.activeSeconds += now - this.changedAt;
    if (active) {
      const sameNote = Math.abs(now - this.lastStart - this.period) <= this.period * NEW_NOTE;
      if (!sameNote) this.starts = [this.lastStart];
      this.starts.push(now);
      if (this.starts.length > AVERAGED_PERIODS + 1) this.starts.shift();
      this.period = Number.isNaN(this.starts[0]) ? 0 : (now - this.starts[0]) / (this.starts.length - 1);
      this.lastStart = now;
    } else if (!Number.isNaN(this.lastStart)) {
      this.lastPulse = now - this.lastStart;
    }
    this.active = active;
    this.changedAt = now;
  }
}
