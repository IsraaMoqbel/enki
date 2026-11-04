import type { PinLevel } from './sim/board';

interface Props {
  name: string;
  /** The package, such as "DIP-8", and each physical pin's label from pin 1 ("PB3", "VCC", "PB5 RESET"). */
  chip: { package: string; pins: string[] };
  /** The level of each pin the program can use, by pin name; other pins (power, reset, crystal) show no level. */
  levels: Readonly<Record<string, PinLevel>>;
  /**
   * For a board drawn as a chip (the Pico, whose package isn't a DIP): whether its own LED is on. It's drawn as a board
   * then, with its USB socket at the end with pin 1 and the LED beside it.
   */
  led?: boolean;
}

const PITCH = 24;
const BODY_WIDTH = 120;
const LEG = 14;
const LABEL_WIDTH = 92;
const MARGIN = 14;

// The caption under the chip: its line and the space above it (.chip figcaption).
const CAPTION = 24;

const LEVEL_TEXT: Record<PinLevel, string> = { high: 'HIGH', low: 'LOW', input: 'input' };

/** How big ChipView draws a chip with `pins` pins, caption included. */
export function chipSize(pins: number): { width: number; height: number } {
  return { width: 2 * (LABEL_WIDTH + LEG) + BODY_WIDTH, height: (pins / 2) * PITCH + 3 * MARGIN + CAPTION };
}

/** The middle of pin `index`'s leg (from 0, for pin 1), of `pins`, and the line its leg is on. */
function pinRow(index: number, pins: number): { left: boolean; y: number } {
  const perSide = pins / 2;
  const left = index < perSide;
  const row = left ? index : pins - 1 - index;
  return { left, y: MARGIN + MARGIN / 2 + row * PITCH + PITCH / 2 };
}

/** Where a wire meets pin `index` (from 0) of a chip with `pins` pins: the outer end of its leg, and which side it's on. */
export function chipPinEnd(index: number, pins: number): { x: number; y: number; left: boolean } {
  const { left, y } = pinRow(index, pins);
  return { x: left ? LABEL_WIDTH : LABEL_WIDTH + 2 * LEG + BODY_WIDTH, y, left };
}

/**
 * A chip in a dual in-line package seen from above: pin 1 at the top left, numbering down the left side and back up
 * the right. Each pin's leg is coloured by its level while a program runs.
 */
export function ChipView({ name, chip, levels, led }: Props) {
  const perSide = chip.pins.length / 2;
  const bodyHeight = perSide * PITCH + MARGIN;
  const { width, height } = chipSize(chip.pins.length);
  const svgHeight = height - CAPTION;
  const bodyLeft = LABEL_WIDTH + LEG;
  const middle = bodyLeft + BODY_WIDTH / 2;
  const board = led !== undefined;

  return (
    <figure className={board ? 'chip chip-board' : 'chip'}>
      <svg
        viewBox={`0 0 ${width} ${svgHeight}`}
        width={width}
        height={svgHeight}
        role="img"
        aria-label={board ? name : `${name}, ${chip.package}`}
      >
        <rect className="chip-body" x={bodyLeft} y={MARGIN} width={BODY_WIDTH} height={bodyHeight} rx={4} />
        {board ? (
          <>
            <rect className="chip-usb" x={middle - 16} y={MARGIN - 6} width={32} height={18} rx={2} />
            <rect className={led ? 'chip-led on' : 'chip-led'} x={bodyLeft + 16} y={MARGIN + 8} width={10} height={6} rx={1}>
              <title>{`The board’s LED, ${led ? 'on' : 'off'}`}</title>
            </rect>
          </>
        ) : (
          // The notch marks the end with pin 1.
          <path className="chip-notch" d={`M ${middle - 10} ${MARGIN} a 10 10 0 0 0 20 0`} />
        )}
        <text className="chip-name" x={middle} y={MARGIN + bodyHeight / 2} textAnchor="middle">
          {board ? chip.package : name.split(' ')[0]}
        </text>
        {chip.pins.map((label, index) => {
          const { left, y } = pinRow(index, chip.pins.length);
          const pinName = label.split(' ')[0];
          const level = levels[pinName];
          const legX = left ? bodyLeft - LEG : bodyLeft + BODY_WIDTH;
          return (
            <g key={index} className={level ? `chip-pin ${level}` : 'chip-pin'}>
              <title>{`Pin ${index + 1}: ${label}${level ? `, ${LEVEL_TEXT[level]}` : ''}`}</title>
              <rect className="chip-leg" x={legX} y={y - 4} width={LEG} height={8} rx={1} />
              <text className="chip-number" x={left ? bodyLeft + 6 : bodyLeft + BODY_WIDTH - 6} y={y + 4} textAnchor={left ? 'start' : 'end'}>
                {index + 1}
              </text>
              <text className="chip-label" x={left ? legX - 6 : legX + LEG + 6} y={y + 4} textAnchor={left ? 'end' : 'start'}>
                {label}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption>
        {name} · <span className="chip-key high">HIGH</span> <span className="chip-key low">LOW</span>{' '}
        <span className="chip-key input">input</span>
      </figcaption>
    </figure>
  );
}
