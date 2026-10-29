import { useEffect, useRef, type RefObject } from 'react';
import { playTone } from '../audio/sound';
import type { PinInfo } from '../sim/board';
import { PART_TYPES } from './partTypes';
import type { PartConfig } from './types';

interface Props {
  part: PartConfig;
  /** The selected board's pins; the pin menu shows the ones this part fits. */
  pins: readonly PinInfo[];
  /** LED brightness or buzzer frequency while running, else 0. */
  output: number;
  soundOn: boolean;
  /** The part's saved settings changed: its pin or knob position. */
  onChange: (part: PartConfig) => void;
  /** The user pressed, released or turned the part (see ConnectedPart.setInput). */
  onInput: (value: number) => void;
  onRemove: () => void;
}

export function PartCard({ part, pins, output, soundOn, onChange, onInput, onRemove }: Props) {
  const type = PART_TYPES[part.kind];

  return (
    <article className="part">
      <div className="part-visual">
        {part.kind === 'led' && <wokwi-led color="red" value={output > 0.004} brightness={output} />}
        {part.kind === 'button' && <ButtonVisual onInput={onInput} />}
        {part.kind === 'potentiometer' && (
          <KnobVisual
            value={part.value ?? 0}
            onTurn={(value) => {
              onChange({ ...part, value });
              onInput(value);
            }}
          />
        )}
        {part.kind === 'buzzer' && <BuzzerVisual frequency={output} soundOn={soundOn} />}
      </div>

      <div className="part-details">
        <div className="part-title">
          <h3>{type.name}</h3>
          <button className="remove" aria-label={`Remove ${type.name}`} onClick={onRemove}>
            ×
          </button>
        </div>
        <label>
          Pin{' '}
          <select value={part.pin} onChange={(event) => onChange({ ...part, pin: event.target.value })}>
            {pins.filter(type.fits).map((pin) => (
              <option key={pin.name} value={pin.name}>
                {pin.pwm ? `${pin.name} ~` : pin.name}
              </option>
            ))}
          </select>
        </label>
        {part.kind === 'potentiometer' && <span className="reading">{part.value ?? 0} of 1023</span>}
        {part.kind === 'buzzer' && <span className="reading">{output > 0 ? `${Math.round(output)} Hz` : 'Silent'}</span>}
        <p className="wiring">{type.wiring}</p>
      </div>
    </article>
  );
}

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
