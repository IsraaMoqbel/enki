import type { Board, PinInfo, PinName } from '../sim/board';
import type { LcdScreen } from './hd44780';

export type PartKind =
  | 'led'
  | 'button'
  | 'potentiometer'
  | 'buzzer'
  | 'servo'
  | 'ultrasonic'
  | 'sevenSegment'
  | 'lcd'
  | 'ledMatrix'
  | 'lightSensor';

/** A part in the project and how it's connected. Saved with the project. */
export interface PartConfig {
  id: string;
  kind: PartKind;
  /** What flowcharts and generated code call the part, such as "led1". */
  name: string;
  /** The board pin each of the part's pins is wired to, by part pin id (see PartType.pins). A pin left out isn't wired. */
  pins: Record<string, PinName>;
  /** The user's setting, for parts with one (see PartType.value). */
  value?: number;
  /** Which version of the part, for parts that come in several (see PartType.variants). */
  variant?: string;
  /** Where the part's top left corner is on the canvas, with the board's at (0, 0). Left out, it goes where there's room (see placeParts). */
  at?: Point;
  /** How the user has shaped the wires of the part's pins, by part pin id. Without one, Enki routes and colours it. */
  wires?: Record<string, WireLook>;
}

/** The colours a wire can be given, as jumper wires come. */
export const WIRE_COLOURS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'brown', 'grey'] as const;
export type WireColour = (typeof WIRE_COLOURS)[number];

/** How the user has shaped a wire: where it bends, in order from the board's pin to the part's, and its colour. */
export interface WireLook {
  bends?: Point[];
  colour?: WireColour;
}

/** A position on the canvas, in CSS pixels at 100% zoom. */
export interface Point {
  x: number;
  y: number;
}

/**
 * What a running part shows: a number (LED brightness, buzzer Hz, servo angle), segment or dot brightnesses, or an LCD
 * screen.
 */
export type PartOutput = number | readonly number[] | LcdScreen;

/** A part connected to a running board. */
export interface ConnectedPart {
  /** Applies what the user did: 1 or 0 for a button press or release, else a new setting (see PartType.value). */
  setInput?(value: number): void;
  /** What the part shows now; brightness and frequency are measured since the last read. */
  read?(): PartOutput;
  disconnect(): void;
}

export interface PartPin {
  id: string;
  /** The pin's name on the part, such as "TRIG" or "A". */
  label: string;
  /** Whether the part's pin can connect to `pin`, for the part's `variant` (left out: the first). */
  fits(pin: PinInfo, variant?: string): boolean;
  /** Why it can't, said as a wire is dragged to `pin` (see pinMisfit). */
  why?(pin: PinInfo, variant?: string): string;
  /** Worth knowing about connecting it to `pin`, if anything, such as whether an LED can dim there. */
  note?(pin: PinInfo): string | undefined;
  /** The variants that have this pin, such as an LCD wired to pins rather than I2C; left out, every variant has it. */
  variants?: string[];
  /** Whether the program reads the pin's voltage, as a knob's wiper or a light sensor's AO, rather than HIGH and LOW. */
  analog?: boolean;
}

export interface PartType {
  kind: PartKind;
  name: string;
  /** New parts are named this plus a number, such as "knob1". */
  baseName: string;
  /** How the part is wired and used, in a line or two for the parts panel. */
  wiring: string;
  /** The part's own pins, each connected to a board pin (see partPins). An I2C part uses the board's I2C pins instead. */
  pins: PartPin[];
  /**
   * A setting the user adjusts while the program runs, such as a knob position. One that spans powers of ten, as a
   * light sensor's lux, has `stepsPerTenfold`: its slider then moves it by the same share at each step.
   */
  value?: { initial: number; min: number; max: number; unit?: string; stepsPerTenfold?: number };
  /** Versions of the part to choose from, each with its own wiring text if it's wired differently. The first is the default. */
  variants?: { id: string; name: string; wiring?: string }[];
  connect(board: Board, part: PartConfig): ConnectedPart;
}
