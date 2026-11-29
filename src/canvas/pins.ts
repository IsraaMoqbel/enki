import { chipPinEnd } from '../ChipView';
import { usesI2c } from '../parts/lcd';
import { partPins } from '../parts/partTypes';
import type { PartConfig, PartKind, Point } from '../parts/types';
import type { PinName } from '../sim/board';
import type { BoardModel } from '../sim/boards';
import { boardSize, frameSize, pictureOffset, type Rect } from './layout';
import type { WireEnds } from './routing';

// Where wires meet pins on the canvas. A pin's spot is where its wire ends, and the way the wire leaves it.

export type Side = 'left' | 'right' | 'up' | 'down';

export interface PinSpot extends Point {
  side: Side;
}

const DIRECTIONS: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

const UNO_PINS =
  'A5.2@87,9 A4.2@97,9 AREF@106,9 GND.1@115.5,9 13@125,9 12@134.5,9 11@144,9 10@153.5,9 9@163,9 8@173,9 7@189,9 ' +
  '6@198.5,9 5@208,9 4@217.5,9 3@227,9 2@236.5,9 1@246,9 0@255.5,9 IOREF@131,191.5 RESET@140.5,191.5 3.3V@150,191.5 ' +
  '5V@160,191.5 GND.2@169.5,191.5 GND.3@179,191.5 VIN@188.5,191.5 A0@208,191.5 A1@217.5,191.5 A2@227,191.5 ' +
  'A3@236.5,191.5 A4@246,191.5 A5@255.5,191.5';

/**
 * The Arduino boards' pins, as @wokwi/elements 1.9.2 gives them (each element's pinInfo): name@x,y on its picture.
 * The Leonardo, drawn by LeonardoView, has the Uno's headers. Pins on the top half of a board face up, the others down.
 */
const BOARD_PINS: Partial<Record<string, string>> = {
  uno: UNO_PINS,
  leonardo: UNO_PINS,
  nano:
    '12@19.7,4.8 11@29.3,4.8 10@38.9,4.8 9@48.5,4.8 8@58.1,4.8 7@67.7,4.8 6@77.3,4.8 5@86.9,4.8 4@96.5,4.8 3@106.1,4.8 ' +
    '2@115.7,4.8 GND.2@125.3,4.8 RESET.2@134.9,4.8 0@144.5,4.8 1@154.1,4.8 13@19.7,62.4 3.3V@29.3,62.4 AREF@38.9,62.4 ' +
    'A0@48.5,62.4 A1@58.1,62.4 A2@67.7,62.4 A3@77.3,62.4 A4@86.9,62.4 A5@96.5,62.4 A6@106.1,62.4 A7@115.7,62.4 ' +
    '5V@125.3,62.4 RESET@134.9,62.4 GND.1@144.5,62.4 VIN@154.1,62.4',
  mega:
    'SCL@90,9 SDA@100,9 AREF@109,9 GND.1@119,9 13@129,9 12@138,9 11@148,9 10@157.5,9 9@167.5,9 8@177,9 7@190,9 6@200,9 ' +
    '5@209.5,9 4@219,9 3@228.5,9 2@238,9 1@247.5,9 0@257.5,9 14@270.5,9 15@280,9 16@289.5,9 17@299,9 18@308.5,9 ' +
    '19@318.5,9 20@328,9 21@337.5,9 5V.1@361,8 5V.2@371,8 22@361,17.5 23@371,17.5 24@361,27.25 25@371,27.25 ' +
    '26@361,36.75 27@371,36.75 28@361,46.25 29@371,46.25 30@361,56 31@371,56 32@361,65.5 33@371,65.5 34@361,75 ' +
    '35@371,75 36@361,84.5 37@371,84.5 38@361,94.25 39@371,94.25 40@361,103.75 41@371,103.75 42@361,113.5 ' +
    '43@371,113.5 44@361,123 45@371,123 46@361,132.75 47@371,132.75 48@361,142.25 49@371,142.25 50@361,152 51@371,152 ' +
    '52@361,161.5 53@371,161.5 GND.4@361,171.25 GND.5@371,171.25 IOREF@136,184.5 RESET@145.5,184.5 3.3V@155,184.5 ' +
    '5V@164.5,184.5 GND.2@174.25,184.5 GND.3@183.75,184.5 VIN@193.5,184.5 A0@208.5,184.5 A1@218,184.5 A2@227.5,184.5 ' +
    'A3@237.25,184.5 A4@246.75,184.5 A5@256.25,184.5 A6@266,184.5 A7@275.5,184.5 A8@290.25,184.5 A9@300,184.5 ' +
    'A10@309.5,184.5 A11@319.25,184.5 A12@328.75,184.5 A13@338.5,184.5 A14@348,184.5 A15@357.75,184.5',
};

/**
 * Where each part's pins are on its picture, by part pin id, from the Wokwi elements' pinInfo: an LED's anode, a
 * button's top left leg, a knob's wiper, a buzzer's +, a servo's PWM wire, an LCD's RS, E and D4–D7, a light sensor's
 * header on its right; and the LED matrix's header, which Enki draws (MatrixVisual).
 */
const PART_PINS: Record<PartKind, Record<string, PinSpot>> = {
  led: { pin: { x: 25, y: 42, side: 'down' } },
  button: { pin: { x: 0, y: 13, side: 'left' } },
  potentiometer: { pin: { x: 39, y: 68.5, side: 'down' } },
  buzzer: { pin: { x: 37, y: 84, side: 'down' } },
  servo: { signal: { x: 0, y: 69, side: 'left' } },
  ultrasonic: { trig: { x: 81.3, y: 94.5, side: 'down' }, echo: { x: 91.3, y: 94.5, side: 'down' } },
  sevenSegment: {
    a: { x: 33.3, y: 3.8, side: 'up' },
    b: { x: 42.9, y: 3.8, side: 'up' },
    c: { x: 33.3, y: 71.8, side: 'down' },
    d: { x: 14.1, y: 71.8, side: 'down' },
    e: { x: 4.5, y: 71.8, side: 'down' },
    f: { x: 14.1, y: 3.8, side: 'up' },
    g: { x: 4.5, y: 3.8, side: 'up' },
    dp: { x: 42.9, y: 71.8, side: 'down' },
  },
  lcd: {
    rs: { x: 60.5, y: 131, side: 'down' },
    e: { x: 80, y: 131, side: 'down' },
    d4: { x: 128, y: 131, side: 'down' },
    d5: { x: 137.5, y: 131, side: 'down' },
    d6: { x: 147, y: 131, side: 'down' },
    d7: { x: 156.5, y: 131, side: 'down' },
  },
  ledMatrix: {
    din: { x: 0, y: 64, side: 'left' },
    cs: { x: 0, y: 76, side: 'left' },
    clk: { x: 0, y: 88, side: 'left' },
  },
  lightSensor: { do: { x: 172, y: 35.8, side: 'right' }, ao: { x: 172, y: 45.5, side: 'right' } },
};

/** Where an LCD's I2C backpack has its SDA and SCL pins, on the LCD's picture. */
const I2C_PINS: Record<'sda' | 'scl', PinSpot> = {
  sda: { x: 4, y: 51, side: 'left' },
  scl: { x: 4, y: 60.5, side: 'left' },
};

/**
 * Where each of the board's pins that parts can use (BoardModel.pins) is on the canvas, by pin name; the board's top
 * left corner is at (0, 0).
 */
export function boardPinSpots(board: BoardModel): Map<PinName, PinSpot> {
  const spots = new Map<PinName, PinSpot>();
  const pins = BOARD_PINS[board.id];
  if (pins) {
    const { height } = boardSize(board);
    for (const entry of pins.split(' ')) {
      const [name, at] = entry.split('@');
      const [x, y] = at.split(',').map(Number);
      spots.set(name, { x, y, side: y < height / 2 ? 'up' : 'down' });
    }
  } else {
    const labels = board.chip!.pins;
    labels.forEach((label, index) => {
      const { x, y, left } = chipPinEnd(index, labels.length);
      spots.set(label.split(' ')[0], { x, y, side: left ? 'left' : 'right' });
    });
  }
  return new Map(board.pins.filter((pin) => spots.has(pin.name)).map((pin) => [pin.name, spots.get(pin.name)!]));
}

/** Where each of the part's pins is on the canvas, by part pin id, with the part at its position. */
export function partPinSpots(part: PartConfig): Map<string, PinSpot> {
  const offset = pictureOffset(part);
  const at = part.at ?? { x: 0, y: 0 };
  return new Map(
    partPins(part).map((pin) => {
      const spot = PART_PINS[part.kind][pin.id];
      return [pin.id, { ...spot, x: at.x + offset.x + spot.x, y: at.y + offset.y + spot.y }];
    }),
  );
}

/** Where an LCD on I2C has its backpack's SDA and SCL pins on the canvas, with the LCD at its position. */
export function i2cPinSpots(part: PartConfig): Record<'sda' | 'scl', PinSpot> {
  const offset = pictureOffset(part);
  const at = part.at ?? { x: 0, y: 0 };
  const place = (spot: PinSpot) => ({ ...spot, x: at.x + offset.x + spot.x, y: at.y + offset.y + spot.y });
  return { sda: place(I2C_PINS.sda), scl: place(I2C_PINS.scl) };
}

/** A wire on the canvas, from a part's pin to the board pin it's wired to. */
export interface CanvasWire {
  /** "<part id> <part pin id>", or "<part id> sda" and "<part id> scl" for an LCD on I2C. */
  key: string;
  part: PartConfig;
  pinId: string;
  /** The pin's name on the part, such as "led1’s pin" or "sensor1’s TRIG". */
  name: string;
  from: PinSpot;
  to: PinSpot;
  pin: PinName;
  /** An LCD's wire to SDA or SCL, which comes with it being on I2C, so it can't be unplugged. */
  fixed: boolean;
  /** Its place among the part's pins facing the same way, and how many they are (see WireEnds.step). */
  step: number;
  steps: number;
}

/**
 * The wires of `parts` (at their positions) to the board pins in `boardSpots`, and an LCD on I2C's to the board's
 * `i2c` pins. A part pin that isn't wired, or is wired to a pin the board doesn't have, has none.
 */
export function wiresOf(
  parts: readonly PartConfig[],
  boardSpots: ReadonlyMap<PinName, PinSpot>,
  i2c: BoardModel['i2c'],
): CanvasWire[] {
  const wires: CanvasWire[] = [];
  for (const part of parts) {
    const spots = partPinSpots(part);
    const steps = stepsOf(spots);
    for (const partPin of partPins(part)) {
      const pin = part.pins[partPin.id];
      const to = pin === undefined ? undefined : boardSpots.get(pin);
      if (!to) continue;
      const name = `${part.name}’s ${partPin.label === 'Pin' ? 'pin' : partPin.label}`;
      const key = `${part.id} ${partPin.id}`;
      const from = spots.get(partPin.id)!;
      wires.push({ key, part, pinId: partPin.id, name, from, to, pin, fixed: false, ...steps.get(partPin.id)! });
    }
    if (usesI2c(part) && i2c) {
      const spots = i2cPinSpots(part);
      (['sda', 'scl'] as const).forEach((id, step) => {
        const to = boardSpots.get(i2c[id]);
        const name = `${part.name}’s ${id.toUpperCase()}`;
        const key = `${part.id} ${id}`;
        if (!to) return;
        wires.push({ key, part, pinId: id, name, from: spots[id], to, pin: i2c[id], fixed: true, step, steps: 2 });
      });
    }
  }
  return wires;
}

/** What routeWires needs of a wire. */
export function wireEnds(wire: CanvasWire): WireEnds {
  const { to, from, part, step, steps } = wire;
  return { board: to, part: from, frame: partFrame(part), step, steps };
}

/** The part's frame on the canvas, at its position. */
export function partFrame(part: PartConfig): Rect {
  return { ...(part.at ?? { x: 0, y: 0 }), ...frameSize(part) };
}

/**
 * Each pin's place among the part's pins that face the same way, and how many they are, by pin id: from the left for
 * pins facing up or down, from the top for the others. Wires to pins further along turn further from the part, so
 * they don't cross on the way in.
 */
function stepsOf(spots: ReadonlyMap<string, PinSpot>): Map<string, { step: number; steps: number }> {
  const steps = new Map<string, { step: number; steps: number }>();
  for (const side of ['up', 'down', 'left', 'right'] as const) {
    const facing = [...spots].filter(([, spot]) => spot.side === side);
    const along = (spot: PinSpot) => (side === 'up' || side === 'down' ? spot.x : spot.y);
    facing
      .sort(([, a], [, b]) => along(a) - along(b))
      .forEach(([id], step) => steps.set(id, { step, steps: facing.length }));
  }
  return steps;
}

/**
 * A wire from `from` to `to` as an SVG path: a curve leaving each pin the way it faces, like a wire that sags. A wire
 * still being dragged, with no pin at its end (`to` without a side), ends where the pointer is.
 */
export function wirePath(from: PinSpot, to: Point & { side?: Side }): string {
  const reach = Math.max(24, Math.hypot(to.x - from.x, to.y - from.y) / 3);
  const out = DIRECTIONS[from.side];
  const back = to.side ? DIRECTIONS[to.side] : { x: 0, y: 0 };
  const round = (n: number) => Math.round(n * 10) / 10;
  const points = [
    [from.x, from.y],
    [from.x + out.x * reach, from.y + out.y * reach],
    [to.x + back.x * reach, to.y + back.y * reach],
    [to.x, to.y],
  ].map(([x, y]) => `${round(x)} ${round(y)}`);
  return `M ${points[0]} C ${points.slice(1).join(', ')}`;
}

/** The point halfway along a wire drawn by wirePath, for its Unplug button. */
export function wireMiddle(from: PinSpot, to: PinSpot): Point {
  const reach = Math.max(24, Math.hypot(to.x - from.x, to.y - from.y) / 3);
  const [out, back] = [DIRECTIONS[from.side], DIRECTIONS[to.side]];
  // A cubic Bézier curve at t = ½: (P0 + 3 P1 + 3 P2 + P3) / 8.
  return {
    x: (from.x + 3 * (from.x + out.x * reach) + 3 * (to.x + back.x * reach) + to.x) / 8,
    y: (from.y + 3 * (from.y + out.y * reach) + 3 * (to.y + back.y * reach) + to.y) / 8,
  };
}
