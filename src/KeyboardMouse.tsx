import { useLayoutEffect, useRef } from 'react';
import { SCREEN, type Click } from './sim/hid';

const BUTTON_NAMES: Record<number, string> = { 1: 'left', 2: 'right', 4: 'middle' };

interface KeyboardProps {
  /** What the board has typed. */
  text: string;
  /** The last key or shortcut that typed nothing, or ''. */
  lastKey: string;
  onClear: () => void;
}

/** What the board has typed as a USB keyboard (Arduino's Keyboard library), as a text box on the computer shows it. */
export function KeyboardBox({ text, lastKey, onClear }: KeyboardProps) {
  const output = useRef<HTMLPreElement>(null);

  // New text goes where the caret is, at the end.
  useLayoutEffect(() => {
    const element = output.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [text]);

  return (
    <section className="serial" aria-label="Keyboard">
      <header>
        <h2>Keyboard</h2>
        <button onClick={onClear} disabled={!text && !lastKey}>
          Clear
        </button>
      </header>
      <pre ref={output} className="serial-output" aria-live="polite">
        {text ? (
          <>
            {text}
            <span className="typed-caret" aria-hidden="true" />
          </>
        ) : (
          <span className="serial-empty">What the board types shows here.</span>
        )}
      </pre>
      {lastKey && (
        <p className="usb-status">
          Last key that typed nothing: <kbd>{lastKey}</kbd>
        </p>
      )}
    </section>
  );
}

interface MouseProps {
  /** The pointer, in the computer's screen pixels (SCREEN). */
  x: number;
  y: number;
  /** The buttons held: 1 left, 2 right, 4 middle. */
  buttons: number;
  /** How far the wheel has turned, in notches; up is positive. */
  wheel: number;
  clicks: readonly Click[];
}

/** The computer's screen with the pointer the board moves as a USB mouse (Arduino's Mouse library), and its clicks. */
export function MouseBox({ x, y, buttons, wheel, clicks }: MouseProps) {
  const held = [1, 2, 4].filter((button) => buttons & button).map((button) => BUTTON_NAMES[button]);
  return (
    <section className="serial" aria-label="Mouse">
      <header>
        <h2>Mouse</h2>
      </header>
      <svg
        className="mouse-screen"
        viewBox={`0 0 ${SCREEN.width} ${SCREEN.height}`}
        role="img"
        aria-label={`The computer’s screen, with the pointer at ${x}, ${y}`}
      >
        {clicks.map((click, index) => (
          <circle
            key={index}
            className={`mouse-click mouse-click-${BUTTON_NAMES[click.button]}`}
            cx={click.x}
            cy={click.y}
            r={14}
            opacity={(index + 1) / clicks.length}
          />
        ))}
        <path
          className={held.length ? 'mouse-pointer mouse-pointer-down' : 'mouse-pointer'}
          transform={`translate(${x} ${y})`}
          d="M0 0 V30 L8 23 L13 35 L18 33 L13 21 H23 Z"
        />
      </svg>
      <p className="usb-status">
        Pointer at {x}, {y} · {held.length ? `${held.join(' and ')} button held` : 'no button held'}
        {wheel !== 0 && ` · wheel turned ${Math.abs(wheel)} ${wheel > 0 ? 'up' : 'down'}`}
      </p>
    </section>
  );
}
