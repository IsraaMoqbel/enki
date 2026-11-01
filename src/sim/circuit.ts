import { PART_TYPES, partPins, wiringKey } from '../parts/partTypes';
import type { ConnectedPart, PartConfig, PartOutput } from '../parts/types';
import type { Board } from './board';

/** A board and the parts wired to it. Parts can be rewired while the program keeps running. */
export class Circuit {
  readonly board: Board;
  private parts = new Map<string, { wiring: string; connected: ConnectedPart }>();
  /** The last input each part was given (see setInput), by part id. */
  private readonly lastInputs = new Map<string, number>();

  constructor(board: Board, parts: readonly PartConfig[] = []) {
    this.board = board;
    this.connect(parts);
  }

  /**
   * Makes the connections match `parts`. Parts whose wiring didn't change stay connected and keep their state
   * (an LCD keeps its text). Parts with pins that don't fit this board are left unconnected.
   */
  connect(parts: readonly PartConfig[]): void {
    const wanted = new Map(parts.map((part) => [part.id, part]));
    for (const [id, { wiring, connected }] of this.parts) {
      const part = wanted.get(id);
      if (part && wiringKey(part) === wiring) continue;
      connected.disconnect();
      this.parts.delete(id);
    }
    for (const part of parts) {
      if (this.parts.has(part.id) || !this.fits(part)) continue;
      const connected = PART_TYPES[part.kind].connect(this.board, part);
      if (part.value !== undefined) {
        connected.setInput?.(part.value);
        this.lastInputs.set(part.id, part.value);
      }
      this.parts.set(part.id, { wiring: wiringKey(part), connected });
    }
  }

  setInput(partId: string, value: number): void {
    this.parts.get(partId)?.connected.setInput?.(value);
    this.lastInputs.set(partId, value);
  }

  /** The last input each part was given: a knob's position, 1 or 0 for a button pressed or released, by part id. */
  get inputs(): ReadonlyMap<string, number> {
    return this.lastInputs;
  }

  /** Reads every part that shows something (see ConnectedPart.read). */
  readOutputs(): Map<string, PartOutput> {
    const outputs = new Map<string, PartOutput>();
    for (const [id, { connected }] of this.parts) {
      if (connected.read) outputs.set(id, connected.read());
    }
    return outputs;
  }

  disconnect(): void {
    for (const { connected } of this.parts.values()) connected.disconnect();
    this.parts.clear();
  }

  private fits(part: PartConfig): boolean {
    return partPins(part).every((partPin) => {
      const pin = this.board.pins.find((p) => p.name === part.pins[partPin.id]);
      return pin !== undefined && partPin.fits(pin, part.variant);
    });
  }
}
