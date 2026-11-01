// What an input pin reads, from its voltage: what a part connects it to, else its pull-up, else what it floats at.

export const SUPPLY_VOLTS = 5;

/** A digital input reads HIGH from half the supply. */
export const HIGH_FROM_VOLTS = SUPPLY_VOLTS / 2;

/**
 * How often a floating pin (an input with nothing connected and no pull-up) takes a new voltage. A real one picks up
 * whatever is near it, such as a hand or mains hum, so it reads HIGH or LOW at random.
 */
export const FLOAT_SECONDS = 0.05;

/** Random numbers from 0 to 1 that repeat for a seed (mulberry32), so tests of boards with floating pins repeat. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The voltage at a pin the program isn't driving: 5 V or 0 V while a part connects it to 5 V or ground (`driven`),
 * else the voltage a part applies (a knob's wiper), else 5 V from its pull-up, else what it floats at (`floating`,
 * undefined on a board that doesn't float its pins, where it's 0 V). A part connecting the pin outweighs a knob, and a
 * knob (a few kΩ) outweighs the pull-up (tens of kΩ), as does a button to 5 V's own pull-down resistor.
 */
export function inputVolts(
  driven: boolean | undefined,
  applied: number | undefined,
  pullUp: boolean,
  floating: number | undefined,
): number {
  if (driven !== undefined) return driven ? SUPPLY_VOLTS : 0;
  return applied ?? (pullUp ? SUPPLY_VOLTS : (floating ?? 0));
}
