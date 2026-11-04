interface Props {
  /** The board's own LED on pin 13. */
  led13: boolean;
  powered: boolean;
}

// The Arduino Leonardo seen from above, drawn here as @wokwi/elements has no Leonardo. It's the Uno's size and shape,
// drawn in the same millimetres as the Wokwi Uno, with its headers in the same places, so its pins are at the Uno's
// spots on the canvas (BOARD_PINS in canvas/pins.ts). The app shows one board, so its filter's id is its own.

/** Where each header starts, and its labels from the left; each pin's hole is 1.46 mm into its 2.54 mm. */
const HEADERS: { x: number; y: number; labels: string[] }[] = [
  { x: 17.497, y: 1.27, labels: ['SCL', 'SDA', 'AREF', 'GND', '~13', '12', '~11', '~10', '~9', '8'] },
  { x: 44.421, y: 1.27, labels: ['7', '~6', '~5', '4', '~3', '2', 'TX 1', 'RX 0'] },
  { x: 26.641, y: 49.53, labels: ['', 'IOREF', 'RESET', '3.3V', '5V', 'GND', 'GND', 'VIN'] },
  { x: 49.501, y: 49.53, labels: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'] },
];
const PITCH = 2.54;
const HOLE = 1.46;

/** The board's outline, with its four mounting holes cut out. */
const OUTLINE =
  'M1 0H64.5L66.04 1.52V12.95L68.58 15.49V48.26L66.04 50.8V52.34A1 1 0 0 1 65.04 53.34H1A1 1 0 0 1 0 52.34V1A1 1 0 0 1 1 0Z' +
  [
    [15.24, 2.54],
    [13.97, 50.8],
    [66.04, 17.78],
    [66.04, 45.72],
  ]
    .map(([x, y]) => `M${x - 1.6} ${y}a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0Z`)
    .join('');

/** The ATmega32U4: a 10 mm square package (TQFP-44) with 11 leads a side, 0.8 mm apart. */
const CHIP = { x: 40, y: 25, size: 10 };
const LEADS = Array.from({ length: 11 }, (_, i) => CHIP.x + 1 + i * 0.8);

export function LeonardoView({ led13, powered }: Props) {
  const led = (x: number, y: number, on: boolean, colour: string) => (
    <g transform={`translate(${x} ${y})`}>
      <rect width={2.6} height={1.2} fill="#c6c6c6" />
      <rect x={0.6} y={-0.1} width={1.35} height={1.4} fill="#eee" stroke="#aaa" strokeWidth={0.05} />
      {on && <circle cx={1.3} cy={0.55} r={1.3} fill={colour} filter="url(#leonardo-glow)" />}
    </g>
  );

  return (
    <svg width="72.58mm" height="53.34mm" viewBox="-4 0 72.58 53.34" role="img" aria-label="Arduino Leonardo">
      <defs>
        <filter id="leonardo-glow" x="-0.8" y="-0.8" width="2.8" height="2.2">
          <feGaussianBlur stdDeviation={0.5} />
        </filter>
      </defs>

      <path d={OUTLINE} fill="#2b6b99" fillRule="evenodd" />

      {/* Reset button */}
      <rect x={3.8} y={1.4} width={6.2} height={6} fill="#9b9b9b" />
      <circle cx={6.9} cy={4.4} r={1.5} fill="#960000" stroke="#777" strokeWidth={0.15} />

      {/* Micro USB socket, at the board's edge */}
      <rect x={-1.2} y={11.6} width={6} height={7.6} rx={0.4} fill="#b3b2b2" />
      <rect x={-1.2} y={13.2} width={1.4} height={4.4} fill="#6f6f6f" />

      {/* Power jack */}
      <rect x={-2.6} y={40.9} width={13.9} height={9.7} rx={1} fill="#1e2021" />
      <rect x={0.2} y={41.4} width={10.1} height={8.4} fill="#333637" />

      {/* Headers */}
      {HEADERS.map(({ x, y, labels }) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <rect width={labels.length * PITCH + 0.38} height={PITCH} fill="#333" />
          {labels.map((_, i) => (
            <rect key={i} x={i * PITCH + HOLE - 0.381} y={HOLE - 0.381} width={0.762} height={0.762} fill="#191919" />
          ))}
        </g>
      ))}
      <g fill="#fff" fontFamily="monospace" fontSize={1.6}>
        {HEADERS.map(({ x, y, labels }) =>
          labels.map((label, i) => {
            const top = y < 10;
            const textX = x + i * PITCH + HOLE + 0.55;
            const textY = top ? y + PITCH + 0.6 : y - 0.6;
            // Read from the board's bottom edge, as the labels on a real board are.
            return (
              <text key={`${x} ${i}`} transform={`translate(${textX} ${textY}) rotate(270)`} textAnchor={top ? 'end' : 'start'}>
                {label}
              </text>
            );
          }),
        )}
      </g>

      {/* ICSP header */}
      <g transform="translate(63 20.2)">
        <rect width={4.8} height={7} rx={0.3} fill="#565656" />
        {[0, 1, 2].map((row) =>
          [0, 1].map((column) => (
            <circle key={`${row} ${column}`} cx={1.13 + column * 2.54} cy={1.0 + row * 2.54} r={0.5} fill="#aaa" />
          )),
        )}
      </g>

      {/* The ATmega32U4 */}
      <g fill="#ddd">
        {LEADS.map((at) => (
          <g key={at}>
            <rect x={at} y={CHIP.y - 1} width={0.37} height={1} />
            <rect x={at} y={CHIP.y + CHIP.size} width={0.37} height={1} />
            <rect x={CHIP.x - 1} y={at - CHIP.x + CHIP.y} width={1} height={0.37} />
            <rect x={CHIP.x + CHIP.size} y={at - CHIP.x + CHIP.y} width={1} height={0.37} />
          </g>
        ))}
      </g>
      <rect x={CHIP.x} y={CHIP.y} width={CHIP.size} height={CHIP.size} rx={0.3} fill="#292c2d" />
      <circle cx={CHIP.x + 1.2} cy={CHIP.y + 1.2} r={0.5} fill="#3c4042" />

      {/* LEDs */}
      {led(26.9, 11.7, led13, '#ff8080')}
      {led(26.9, 16.2, false, 'yellow')}
      {led(26.9, 18.5, false, 'yellow')}
      {led(57.3, 16.2, powered, '#80ff80')}
      <g fill="#fff" fontSize={1.8} fontFamily="sans-serif">
        <text x={26.5} y={13} textAnchor="end">L</text>
        <text x={26.5} y={17.5} textAnchor="end">TX</text>
        <text x={26.5} y={19.8} textAnchor="end">RX</text>
        <text x={60.9} y={17.5}>ON</text>
        <text x={31} y={21} fontSize={3} fontWeight="bold">LEONARDO</text>
      </g>
    </svg>
  );
}
