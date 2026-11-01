import { fontA00 } from '@wokwi/elements/dist/esm/lcd1602-font-a00.js';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { playTone } from '../audio/sound';
import type { PinName } from '../sim/board';
import type { BoardModel } from '../sim/boards';
import type { LcdScreen } from './hd44780';
import { usesI2c } from './lcd';
import { PART_TYPES, partPins } from './partTypes';
import type { PartConfig, PartOutput } from './types';

interface Props {
  part: PartConfig;
  board: BoardModel;
  /** What the part shows while running (see ConnectedPart.read); undefined when stopped. */
  output: PartOutput | undefined;
  /** Board pins that more than one part uses. */
  sharedPins: ReadonlySet<PinName>;
  /** What's wrong with the part's name, if anything. */
  nameProblem: string | undefined;
  soundOn: boolean;
  /** The part's saved settings changed: name, pins, variant or value. */
  onChange: (part: PartConfig) => void;
  /** The part's name changed from one valid name to another, once the user finished typing it. */
  onRename: (from: string, to: string) => void;
  /** The user pressed, released or adjusted the part (see ConnectedPart.setInput). */
  onInput: (value: number) => void;
  onRemove: () => void;
}

// Parts whose picture is too wide to sit beside the settings.
const WIDE = new Set(['servo', 'ultrasonic', 'lcd']);

export function PartCard(props: Props) {
  const { part, board, output, sharedPins, nameProblem, soundOn, onChange, onRename, onInput, onRemove } = props;
  const type = PART_TYPES[part.kind];
  // The name when its field got focus: the flowchart follows a rename once the field loses focus.
  const renamingFrom = useRef<string | null>(null);
  const number = typeof output === 'number' ? output : 0;
  const ownPins = usesI2c(part) ? (board.i2c ? [board.i2c.sda, board.i2c.scl] : []) : Object.values(part.pins);
  const pins = partPins(part);
  const shared = ownPins.filter((pin) => sharedPins.has(pin));
  const setValue = (value: number) => {
    onChange({ ...part, value });
    onInput(value);
  };

  return (
    <article className={WIDE.has(part.kind) ? 'part wide' : 'part'}>
      <div className="part-visual">
        {part.kind === 'led' && <wokwi-led color={part.variant ?? 'red'} value={number > 0.004} brightness={number} />}
        {part.kind === 'button' && <ButtonVisual onInput={onInput} />}
        {part.kind === 'potentiometer' && <KnobVisual value={part.value ?? 0} onTurn={setValue} />}
        {part.kind === 'buzzer' && <BuzzerVisual frequency={number} soundOn={soundOn} />}
        {part.kind === 'servo' && <ServoVisual angle={typeof output === 'number' ? output : undefined} />}
        {part.kind === 'ultrasonic' && <wokwi-hc-sr04 />}
        {part.kind === 'sevenSegment' && (
          <wokwi-7segment color="red" values={Array.isArray(output) ? output.map((share) => (share > 0.05 ? 1 : 0)) : OFF} />
        )}
        {part.kind === 'lcd' && <LcdVisual screen={output as LcdScreen | undefined} i2c={usesI2c(part)} />}
      </div>

      <div className="part-details">
        <div className="part-title">
          <input
            className="part-name"
            aria-label={`${type.name} name`}
            value={part.name}
            spellCheck={false}
            autoCapitalize="off"
            onFocus={() => (renamingFrom.current = part.name)}
            onBlur={() => {
              const from = renamingFrom.current;
              renamingFrom.current = null;
              if (from && from !== part.name && !nameProblem) onRename(from, part.name);
            }}
            onChange={(event) => onChange({ ...part, name: event.target.value.trim() })}
          />
          <h3>{type.name}</h3>
          <button className="remove" aria-label={`Remove ${part.name}`} onClick={onRemove}>
            ×
          </button>
        </div>
        {nameProblem && <p className="notice">{nameProblem}</p>}

        {pins.length > 0 && (
          <div className="part-pins">
            {pins.map((partPin) => (
              <label key={partPin.id}>
                {partPin.label}{' '}
                <select
                  className={sharedPins.has(part.pins[partPin.id]) ? 'shared' : undefined}
                  value={part.pins[partPin.id]}
                  onChange={(event) => onChange({ ...part, pins: { ...part.pins, [partPin.id]: event.target.value } })}
                >
                  {board.pins.filter((pin) => partPin.fits(pin, part.variant)).map((pin) => (
                    <option key={pin.name} value={pin.name}>
                      {pin.pwm ? `${pin.name} ~` : pin.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
        {usesI2c(part) &&
          (board.i2c ? (
            <span>
              SDA → {board.i2c.sda} · SCL → {board.i2c.scl}
            </span>
          ) : (
            <p className="notice">This chip has no I2C, so the LCD can’t connect to it.</p>
          ))}

        {type.variants && (
          <select
            aria-label={`${type.name} type`}
            value={part.variant}
            onChange={(event) => onChange({ ...part, variant: event.target.value })}
          >
            {type.variants.map((variant) => (
              <option key={variant.id} value={variant.id}>
                {variant.name}
              </option>
            ))}
          </select>
        )}

        {type.value && part.kind !== 'potentiometer' && (
          <label className="slider">
            <input
              type="range"
              min={type.value.min}
              max={type.value.max}
              value={part.value ?? type.value.initial}
              onChange={(event) => setValue(Number(event.target.value))}
            />
            <span className="reading">
              {part.value ?? type.value.initial} {type.value.unit}
            </span>
          </label>
        )}
        {part.kind === 'potentiometer' && <span className="reading">{part.value ?? 0} of 1023</span>}
        {part.kind === 'buzzer' && <span className="reading">{number > 0 ? `${Math.round(number)} Hz` : 'Silent'}</span>}
        {part.kind === 'servo' && typeof output === 'number' && <span className="reading">{Math.round(output)}°</span>}

        {shared.length > 0 && (
          <p className="notice">
            {shared.length === 1 ? `Pin ${shared[0]} is` : `Pins ${shared.join(', ')} are`} also used by another part.
          </p>
        )}
        <p className="wiring">{type.variants?.find((variant) => variant.id === part.variant)?.wiring ?? type.wiring}</p>
      </div>
    </article>
  );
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
