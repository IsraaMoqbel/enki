import type { PinInfo, PinName } from '../sim/board';
import { samePin } from '../sim/boards';
import { button, buzzer, led, potentiometer } from './basic';
import { lcd } from './lcd';
import { servo } from './servo';
import { sevenSegment } from './sevenSegment';
import type { PartConfig, PartKind, PartType } from './types';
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
};

/** Identifies how a part is connected. When it changes, the part has to be reconnected. */
export function wiringKey(part: PartConfig): string {
  const pins = PART_TYPES[part.kind].pins.map((pin) => part.pins[pin.id]).join(',');
  return `${part.kind}:${pins}:${part.variant ?? ''}`;
}

/**
 * A new part of `kind`, on pins that fit it, avoiding `used` pins while there are others, and named with the first
 * number that makes its name unique among `names`.
 */
export function newPart(
  kind: PartKind,
  boardPins: readonly PinInfo[],
  used: ReadonlySet<PinName>,
  names: ReadonlySet<string>,
): PartConfig {
  const type = PART_TYPES[kind];
  let number = 1;
  while (names.has(`${type.baseName}${number}`)) number++;
  const taken = new Set(used);
  const pins: Record<string, PinName> = {};
  for (const partPin of type.pins) {
    const choices = boardPins.filter((pin) => partPin.fits(pin));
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
    ...(type.variants && { variant: type.variants[0].id }),
  };
}

/**
 * Keeps each of the part's pins if the board has it and it fits. Otherwise moves it to the pin with the same Arduino
 * number on the board it came from (`from`), so PD2 on a bare ATmega328P becomes 2 on an Uno, or else to the first
 * pin that fits and isn't in `taken`. Adds the pins the part ends up on to `taken`. A pin with nothing to fit on the
 * board stays as it is.
 */
export function fitPartToBoard(
  part: PartConfig,
  boardPins: readonly PinInfo[],
  from: readonly PinInfo[] = [],
  taken: Set<PinName> = new Set(),
): PartConfig {
  const pins = { ...part.pins };
  for (const partPin of PART_TYPES[part.kind].pins) {
    const fits = (name: PinName | undefined) =>
      boardPins.some((pin) => pin.name === name && partPin.fits(pin, part.variant));
    if (!fits(pins[partPin.id])) {
      const same = samePin(pins[partPin.id], from, boardPins);
      const choices = boardPins.filter((pin) => partPin.fits(pin, part.variant));
      // With no pin that fits (a knob on a chip with no A/D), the part keeps its pin and isn't connected.
      const free = choices.find((pin) => !taken.has(pin.name)) ?? choices[0];
      if (fits(same) || free) pins[partPin.id] = fits(same) ? same! : free.name;
    }
    taken.add(pins[partPin.id]);
  }
  return { ...part, pins };
}
