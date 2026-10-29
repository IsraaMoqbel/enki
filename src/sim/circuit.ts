import { PART_TYPES } from '../parts/partTypes';
import type { ConnectedPart, PartConfig } from '../parts/types';
import type { Board } from './board';

/** A board and the parts wired to it. Parts can be rewired while the program keeps running. */
export class Circuit {
  readonly board: Board;
  private readonly parts = new Map<string, ConnectedPart>();

  constructor(board: Board, parts: readonly PartConfig[] = []) {
    this.board = board;
    this.connect(parts);
  }

  /** Replaces all connections with `parts`. Parts whose pin doesn't fit this board are left unconnected. */
  connect(parts: readonly PartConfig[]): void {
    this.disconnect();
    for (const part of parts) {
      const type = PART_TYPES[part.kind];
      const pin = this.board.pins.find((p) => p.name === part.pin);
      if (!pin || !type.fits(pin)) continue;
      const connected = type.connect(this.board, part.pin);
      if (part.value !== undefined) connected.setInput?.(part.value);
      this.parts.set(part.id, connected);
    }
  }

  setInput(partId: string, value: number): void {
    this.parts.get(partId)?.setInput?.(value);
  }

  /** Reads every part that has an output (see ConnectedPart.read). */
  readOutputs(): Map<string, number> {
    const outputs = new Map<string, number>();
    for (const [id, part] of this.parts) {
      if (part.read) outputs.set(id, part.read());
    }
    return outputs;
  }

  disconnect(): void {
    for (const part of this.parts.values()) part.disconnect();
    this.parts.clear();
  }
}
