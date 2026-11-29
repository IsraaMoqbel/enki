import { useRef } from 'react';
import type { PinName } from '../sim/board';
import type { BoardModel } from '../sim/boards';
import { usesI2c } from './lcd';
import { PART_TYPES, boardPinsUsed, partPins, settingAt, sliderPosition } from './partTypes';
import { partReading } from './PartVisual';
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
  /** The part's saved settings changed: name, pins, variant or value. */
  onChange: (part: PartConfig) => void;
  /** The part's name changed from one valid name to another, once the user finished typing it. */
  onRename: (from: string, to: string) => void;
  /** The user adjusted the part's setting (see ConnectedPart.setInput). */
  onInput: (value: number) => void;
  onRemove: () => void;
}

/** The selected part's settings beside the canvas: its name, pins, variant and setting, and how it's wired. */
export function PartSettings(props: Props) {
  const { part, board, output, sharedPins, nameProblem, onChange, onRename, onInput, onRemove } = props;
  const type = PART_TYPES[part.kind];
  // The name when its field got focus: the flowchart follows a rename once the field loses focus.
  const renamingFrom = useRef<string | null>(null);
  const pins = partPins(part);
  const shared = boardPinsUsed(part, board).filter((pin) => sharedPins.has(pin));
  const reading = partReading(part, output);
  const setValue = (value: number) => {
    onChange({ ...part, value });
    onInput(value);
  };

  return (
    <article className="part-settings" aria-label={`${part.name}’s settings`}>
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
                value={part.pins[partPin.id] ?? ''}
                onChange={(event) => {
                  const pins = { ...part.pins, [partPin.id]: event.target.value };
                  if (!event.target.value) delete pins[partPin.id];
                  onChange({ ...part, pins });
                }}
              >
                <option value="">Not wired</option>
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

      {type.value && (
        <label className="slider">
          <input
            type="range"
            aria-valuetext={reading}
            min={sliderPosition(type.value, type.value.min)}
            max={sliderPosition(type.value, type.value.max)}
            value={sliderPosition(type.value, part.value ?? type.value.initial)}
            onChange={(event) => setValue(settingAt(type.value!, Number(event.target.value)))}
          />
          <span className="reading">{reading}</span>
        </label>
      )}
      {!type.value && reading && <span className="reading">{reading}</span>}

      {shared.length > 0 && (
        <p className="notice">
          {shared.length === 1 ? `Pin ${shared[0]} is` : `Pins ${shared.join(', ')} are`} also used by another part.
        </p>
      )}
      <p className="wiring">{type.variants?.find((variant) => variant.id === part.variant)?.wiring ?? type.wiring}</p>
    </article>
  );
}
