import type { PinInfo, PinName } from '../sim/board';
import { samePin, type BoardModel } from '../sim/boards';
import { button, buzzer, led, notDigital, potentiometer } from './basic';
import { lcd, usesI2c } from './lcd';
import { ledMatrix } from './ledMatrix';
import { lightSensor } from './lightSensor';
import { servo } from './servo';
import { sevenSegment } from './sevenSegment';
import type { PartConfig, PartKind, PartPin, PartType, WireLook } from './types';
import { ultrasonic } from './ultrasonic';

export const PART_TYPES: Record<PartKind, PartType> = {
  led,
  button,
  potentiometer,
  buzzer,
  servo,
  ultrasonic,
  sevenSegment,
  lcd,
  ledMatrix,
  lightSensor,
};

/**
 * A part's name in a sentence: "an LED", "a push button", "an ultrasonic sensor (HC-SR04)". The first word is
 * lowercased unless it's in capitals, and LED and LCD take "an", as they're said starting with "el".
 */
export function aPart(name: string): string {
  const [first, ...rest] = name.split(' ');
  const phrase = [first === first.toUpperCase() ? first : first.toLowerCase(), ...rest].join(' ');
  return `${/^([aeiou]|L(ED|CD)\b)/i.test(phrase) ? 'an' : 'a'} ${phrase}`;
}

/** The part's own pins for its variant (see PartPin.variants). */
export function partPins(part: Pick<PartConfig, 'kind' | 'variant'>): PartPin[] {
  const type = PART_TYPES[part.kind];
  const variant = part.variant ?? type.variants?.[0].id ?? '';
  return type.pins.filter((pin) => !pin.variants || pin.variants.includes(variant));
}

/** The board pins whose voltage a part's code reads (see PartPin.analog): a knob's, a light sensor's AO. */
export function analogPinsOf(part: PartConfig): PinName[] {
  return partPins(part).filter((pin) => pin.analog && part.pins[pin.id] !== undefined).map((pin) => part.pins[pin.id]);
}

/** The board pins a part's code uses as HIGH and LOW: all of its own but those it reads as a voltage. */
export function digitalPinsOf(part: PartConfig): PinName[] {
  return partPins(part).filter((pin) => !pin.analog && part.pins[pin.id] !== undefined).map((pin) => part.pins[pin.id]);
}

/**
 * Where a part's setting, `value`, is on its slider (see PartType.value): the setting itself, or for one that spans
 * powers of ten, its step up from the least, which is step 0.
 */
export function sliderPosition(setting: NonNullable<PartType['value']>, value: number): number {
  const { min, stepsPerTenfold } = setting;
  return stepsPerTenfold ? Math.round(stepsPerTenfold * Math.log10(value / min)) : value;
}

/** The part's setting at slider `position`: for one that spans powers of ten, rounded to two figures, as 120 lux. */
export function settingAt(setting: NonNullable<PartType['value']>, position: number): number {
  const { min, max, stepsPerTenfold } = setting;
  if (!stepsPerTenfold) return position;
  const value = Number((min * Math.pow(10, position / stepsPerTenfold)).toPrecision(2));
  return Math.min(Math.max(value, min), max);
}

/** The part's pins that aren't wired to the board. */
export function unwiredPins(part: PartConfig): PartPin[] {
  return partPins(part).filter((pin) => part.pins[pin.id] === undefined);
}

/** Whether every one of the part's pins is wired; only then does it work, and get code. */
export const isWired = (part: PartConfig) => unwiredPins(part).length === 0;

/** Why `partPin` of a part with `variant` can't connect to the board's `pin`, or null if it can. */
export function pinMisfit(partPin: PartPin, pin: PinInfo, variant?: string): string | null {
  if (partPin.fits(pin, variant)) return null;
  return partPin.why?.(pin, variant) ?? (pin.digital ? `Pin ${pin.name} doesn’t fit ${partPin.label}` : notDigital(pin));
}

/** The board pins a part uses: its own, or the board's SDA and SCL for a part on I2C. */
export function boardPinsUsed(part: PartConfig, board: Pick<BoardModel, 'i2c'>): PinName[] {
  return usesI2c(part) ? (board.i2c ? [board.i2c.sda, board.i2c.scl] : []) : Object.values(part.pins);
}

/** Identifies how a part is connected. When it changes, the part has to be reconnected. */
export function wiringKey(part: PartConfig): string {
  const pins = partPins(part).map((pin) => part.pins[pin.id]).join(',');
  return `${part.kind}:${pins}:${part.variant ?? ''}`;
}

/**
 * The board pins that fit `partPin`, in the order new parts take them: on a PIC, the pins standing in for an Uno's
 * come first, in the Uno's order (RB0 for 2, RB1 for 3, …), so a part goes where it would on an Uno, and not on
 * RA4, which can't drive HIGH.
 */
function choicesFor(partPin: PartPin, boardPins: readonly PinInfo[], variant: string | undefined): PinInfo[] {
  const rank = (pin: PinInfo) => {
    if (pin.arduino === undefined) return Infinity;
    return pin.arduino.startsWith('A') ? 100 + Number(pin.arduino.slice(1)) : Number(pin.arduino);
  };
  return boardPins.filter((pin) => partPin.fits(pin, variant)).sort((a, b) => rank(a) - rank(b));
}

/**
 * A new part of `kind`, on pins that fit it, avoiding `used` pins while there are others, and named with the first
 * number that makes its name unique among `names`. It's the first of its kind's variants unless `variant` is given.
 */
export function newPart(
  kind: PartKind,
  boardPins: readonly PinInfo[],
  used: ReadonlySet<PinName>,
  names: ReadonlySet<string>,
  variant = PART_TYPES[kind].variants?.[0].id,
): PartConfig {
  const type = PART_TYPES[kind];
  let number = 1;
  while (names.has(`${type.baseName}${number}`)) number++;
  const taken = new Set(used);
  const pins: Record<string, PinName> = {};
  for (const partPin of partPins({ kind, variant })) {
    const choices = choicesFor(partPin, boardPins, variant);
    const pin = choices.find((p) => !taken.has(p.name)) ?? choices[0];
    pins[partPin.id] = pin.name;
    taken.add(pin.name);
  }
  return {
    id: crypto.randomUUID(),
    kind,
    name: `${type.baseName}${number}`,
    pins,
    ...(type.value && { value: type.value.initial }),
    ...(variant !== undefined && { variant }),
  };
}

/** Whether the board has a different pin for each of the pins a part of `kind` and `variant` has. */
export function fitsOnBoard(kind: PartKind, boardPins: readonly PinInfo[], variant?: string): boolean {
  const taken = new Set<PinName>();
  return partPins({ kind, variant }).every((partPin) => {
    const pin = choicesFor(partPin, boardPins, variant).find((p) => !taken.has(p.name));
    if (pin) taken.add(pin.name);
    return pin !== undefined;
  });
}

/**
 * `part` with its wires' looks (PartConfig.wires) kept where they still fit: a pin that's no longer wired loses its
 * look, and one wired to another board pin than in `before` keeps its colour but not its bends, which went to the
 * old pin. A part left with no looks has no `wires`.
 */
export function keepWireLooks(part: PartConfig, before: PartConfig): PartConfig {
  if (!part.wires) return part;
  const { wires, ...rest } = part;
  const kept: Record<string, WireLook> = {};
  for (const [pinId, look] of Object.entries(wires)) {
    if (part.pins[pinId] === undefined) continue;
    const moved = part.pins[pinId] !== before.pins[pinId];
    const { bends, colour } = look;
    const keep: WireLook = { ...(bends && !moved && { bends }), ...(colour && { colour }) };
    if (keep.bends || keep.colour) kept[pinId] = keep;
  }
  return Object.keys(kept).length ? { ...rest, wires: kept } : rest;
}

/** `part` without its wires' bends, which belong to another board's pins, keeping their colours. */
export function withoutBends(part: PartConfig): PartConfig {
  return keepWireLooks(part, { ...part, pins: {} });
}

/**
 * Keeps each of the part's pins if the board has it and it fits. Otherwise moves it to the pin with the same Arduino
 * number on the board it came from (`from`), so PD2 on a bare ATmega328P becomes 2 on an Uno, or else to the first
 * pin that fits and isn't in `taken`. Adds the pins the part ends up on to `taken`. A pin with nothing to fit on the
 * board stays as it is, and one that isn't wired stays unwired. Pins its variant doesn't have are dropped.
 */
export function fitPartToBoard(
  part: PartConfig,
  boardPins: readonly PinInfo[],
  from: readonly PinInfo[] = [],
  taken: Set<PinName> = new Set(),
): PartConfig {
  const pins: Record<string, PinName> = {};
  for (const partPin of partPins(part)) {
    const fits = (name: PinName | undefined) =>
      boardPins.some((pin) => pin.name === name && partPin.fits(pin, part.variant));
    const now = part.pins[partPin.id];
    if (now === undefined) continue;
    if (fits(now)) {
      pins[partPin.id] = now;
    } else {
      const same = samePin(now, from, boardPins);
      const choices = choicesFor(partPin, boardPins, part.variant);
      // With no pin that fits (a knob on a chip with no A/D), the part keeps its pin and isn't connected.
      const free = choices.find((pin) => !taken.has(pin.name)) ?? choices[0];
      pins[partPin.id] = fits(same) ? same! : (free?.name ?? now);
    }
    taken.add(pins[partPin.id]);
  }
  return { ...part, pins };
}
