import type { Board, PinInfo, PinName } from '../sim/board';

export type PartKind = 'led' | 'button' | 'potentiometer' | 'buzzer';

/** A part in the project and where it's connected. Saved with the project. */
export interface PartConfig {
  id: string;
  kind: PartKind;
  pin: PinName;
  /** Knob position, 0–1023, for a potentiometer. */
  value?: number;
}

/** A part connected to a running board. */
export interface ConnectedPart {
  /** Applies what the user did: 1 or 0 for a button press or release, 0–1023 for a knob. */
  setInput?(value: number): void;
  /** The part's output since the last read: brightness 0–1 for an LED, frequency in Hz for a buzzer. */
  read?(): number;
  disconnect(): void;
}

export interface PartType {
  kind: PartKind;
  name: string;
  /** How the part is wired, in one line for the parts panel. */
  wiring: string;
  /** Whether the part can be connected to `pin`. */
  fits(pin: PinInfo): boolean;
  connect(board: Board, pin: PinName): ConnectedPart;
}
