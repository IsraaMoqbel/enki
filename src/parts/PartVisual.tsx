import { fontA00 } from '@wokwi/elements/dist/esm/lcd1602-font-a00.js';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { playTone } from '../audio/sound';
import type { LcdScreen } from './hd44780';
import { usesI2c } from './lcd';
import { PART_TYPES } from './partTypes';
import type { PartConfig, PartOutput } from './types';

interface Props {
  part: PartConfig;
  /** What the part shows while running (see ConnectedPart.read); undefined when stopped. */
  output: PartOutput | undefined;
  soundOn: boolean;
  /** The user pressed, released or adjusted the part (see ConnectedPart.setInput). */
  onInput: (value: number) => void;
  /** The user turned the knob to `value`, a setting saved with the part. */
  onTurn: (value: number) => void;
}

/** What a part looks like on the canvas, as it is now: an LED lit, a servo turned, an LCD's characters. */
export function PartVisual({ part, output, soundOn, onInput, onTurn }: Props) {
  const number = typeof output === 'number' ? output : 0;
  return (
    <>
      {part.kind === 'led' && <wokwi-led color={part.variant ?? 'red'} value={number > 0.004} brightness={number} />}
      {part.kind === 'button' && <ButtonVisual onInput={onInput} />}
      {part.kind === 'potentiometer' && <KnobVisual value={part.value ?? 0} onTurn={onTurn} />}
      {part.kind === 'buzzer' && <BuzzerVisual frequency={number} soundOn={soundOn} />}
      {part.kind === 'servo' && <ServoVisual angle={typeof output === 'number' ? output : undefined} />}
      {part.kind === 'ultrasonic' && <wokwi-hc-sr04 />}
      {part.kind === 'sevenSegment' && (
        <wokwi-7segment color="red" values={Array.isArray(output) ? output.map((share) => (share > 0.05 ? 1 : 0)) : OFF} />
      )}
      {part.kind === 'lcd' && <LcdVisual screen={output as LcdScreen | undefined} i2c={usesI2c(part)} />}
    </>
  );
}

/** A part's reading in a few words, such as a knob's position or a buzzer's note, or '' for parts without one. */
export function partReading(part: PartConfig, output: PartOutput | undefined): string {
  if (part.kind === 'buzzer') return typeof output === 'number' && output > 0 ? `${Math.round(output)} Hz` : 'Silent';
  if (part.kind === 'servo') return typeof output === 'number' ? `${Math.round(output)}°` : '';
  const value = PART_TYPES[part.kind].value;
  if (!value) return '';
  const now = part.value ?? value.initial;
  return value.unit ? `${now} ${value.unit}` : `${now} of ${value.max}`;
}

const OFF = Array<number>(8).fill(0);

function ButtonVisual({ onInput }: { onInput: (value: number) => void }) {
  const ref = useRef<HTMLElement>(null);
  useElementEvent(ref, 'button-press', () => onInput(1));
  useElementEvent(ref, 'button-release', () => onInput(0));
  return <wokwi-pushbutton ref={ref} color="green" />;
}

function KnobVisual({ value, onTurn }: { value: number; onTurn: (value: number) => void }) {
  const ref = useRef<HTMLElement & { value: number }>(null);
  useElementEvent(ref, 'input', () => onTurn(Math.round(ref.current!.value)));
  return <wokwi-potentiometer ref={ref} value={value} />;
}

function BuzzerVisual({ frequency, soundOn }: { frequency: number; soundOn: boolean }) {
  const hz = Math.round(frequency);
  useEffect(() => (soundOn && hz > 0 ? playTone(hz) : undefined), [hz, soundOn]);
  return <wokwi-buzzer hasSignal={hz > 0} />;
}

/** A real servo stays where it was when the program stops, so the picture keeps its last angle. */
function ServoVisual({ angle }: { angle: number | undefined }) {
  const last = useRef(90);
  useEffect(() => {
    if (angle !== undefined) last.current = angle;
  });
  return <wokwi-servo angle={angle ?? last.current} />;
}

const BLANK = new Uint8Array(32).fill(0x20);

function LcdVisual({ screen, i2c }: { screen: LcdScreen | undefined; i2c: boolean }) {
  const custom = screen?.customCharacters;
  const customKey = custom?.join(',') ?? '';
  const font = useMemo(() => fontWithCustomCharacters(custom), [customKey]);
  return (
    <wokwi-lcd1602
      pins={i2c ? 'i2c' : 'full'}
      characters={screen?.characters ?? BLANK}
      font={font}
      backlight={screen?.backlight ?? false}
      cursor={screen?.cursor?.underline ?? false}
      blink={screen?.cursor?.blink ?? false}
      cursorX={screen?.cursor?.x ?? 0}
      cursorY={screen?.cursor?.y ?? 0}
    />
  );
}

/** Wokwi's LCD font with characters 0–15 replaced by the custom ones (8–15 repeat 0–7, as on the real chip). */
function fontWithCustomCharacters(custom: Uint8Array | undefined): Uint8Array {
  const font = fontA00.slice();
  if (!custom) return font;
  for (let code = 0; code < 16; code++) {
    for (let row = 0; row < 8; row++) {
      // The LCD stores the leftmost pixel in bit 4; Wokwi's font stores it in bit 0.
      const bits = custom[(code % 8) * 8 + row];
      let reversed = 0;
      for (let bit = 0; bit < 5; bit++) if (bits & (1 << bit)) reversed |= 1 << (4 - bit);
      font[code * 8 + row] = reversed;
    }
  }
  return font;
}

/** Listens for a web component's own event, always calling the latest `handler`. */
function useElementEvent(ref: RefObject<HTMLElement | null>, type: string, handler: () => void) {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const listener = () => latest.current();
    element.addEventListener(type, listener);
    return () => element.removeEventListener(type, listener);
  }, [ref, type]);
}
