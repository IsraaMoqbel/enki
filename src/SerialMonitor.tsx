import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SerialPort } from './sim/boards';
import { BAUD_RATES } from './sim/uart';

/** What the monitor can end each line it sends with, as in Arduino's serial monitor. */
export const LINE_ENDINGS = [
  { text: '', name: 'No line ending' },
  { text: '\n', name: 'Newline' },
  { text: '\r', name: 'Carriage return' },
  { text: '\r\n', name: 'Both NL & CR' },
];

/** How the monitor names a port: Serial1 (TX 18, RX 19), or Serial (USB). */
export function portLabel({ name, pins }: SerialPort): string {
  return pins === 'usb' ? `${name} (USB)` : `${name} (TX ${pins.tx}, RX ${pins.rx})`;
}

interface Props {
  /** What the program has sent so far from the port shown. */
  text: string;
  /**
   * The board's serial ports (serialPorts), which the monitor chooses between when there's more than Serial, and how
   * many bytes each has sent, by its number, to say which have sent more since they were last shown.
   */
  ports: readonly SerialPort[];
  sent: readonly number[];
  /** The number of the port shown, which what's typed goes to. */
  port: number;
  onPort: (port: number) => void;
  /** Whether a program is running, so it can be sent text. */
  running: boolean;
  /** What each line sent ends with (see LINE_ENDINGS). */
  lineEnding: string;
  onLineEnding: (ending: string) => void;
  /**
   * The rate the monitor reads and sends at (BAUD_RATES), and the one the program's serial port is set to, while it's
   * on: where they differ, what's sent each way comes out as other bytes, as on a real board, and the monitor says so.
   * A port on USB takes any rate.
   */
  baud: number;
  onBaud: (baud: number) => void;
  programBaud: number | null;
  onSend: (text: string) => void;
  onClear: () => void;
  /** What the box to send text says while a program runs, if not that it sends text to the program. */
  sendHint?: string;
}

/**
 * What the program sends from a serial port (Serial.print, or a flowchart's Print block), and a box to send it a line
 * of text, as Arduino's serial monitor does. On a board with more ports than Serial, it shows one at a time.
 */
export function SerialMonitor(props: Props) {
  const { text, ports, sent, port, onPort, running, lineEnding, onLineEnding, onSend, onClear, sendHint } = props;
  const { baud, onBaud, programBaud } = props;
  const [line, setLine] = useState('');
  const output = useRef<HTMLPreElement>(null);
  // Follows new output while scrolled to the bottom; scrolling up to read stops that until scrolled back down.
  const following = useRef(true);
  // How many bytes each port had sent when it was last shown.
  const seen = useRef(new Map<number, number>());
  const shown = ports.find(({ number }) => number === port) ?? ports[0];
  const choosing = ports.length > 1;
  const unread = ports.filter(({ number }) => number !== port && (sent[number] ?? 0) > (seen.current.get(number) ?? 0));
  const usb = shown?.pins === 'usb';
  const mismatch = !usb && programBaud !== null && rateMismatch(programBaud, baud);

  useLayoutEffect(() => {
    const element = output.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [text]);

  useEffect(() => {
    // A new program counts from 0 again.
    for (const { number } of ports) if ((sent[number] ?? 0) < (seen.current.get(number) ?? 0)) seen.current.set(number, 0);
    seen.current.set(port, sent[port] ?? 0);
  });

  return (
    <section className="serial" aria-label="Serial monitor">
      <header>
        <h2>Serial monitor</h2>
        <div className="serial-tools">
          {unread.map((other) => (
            <button key={other.number} className="serial-unread" onClick={() => onPort(other.number)}>
              New on {other.name}
            </button>
          ))}
          {choosing && (
            <select aria-label="Port" value={port} onChange={(event) => onPort(Number(event.target.value))}>
              {ports.map((option) => (
                <option key={option.number} value={option.number}>
                  {portLabel(option)}
                </option>
              ))}
            </select>
          )}
          <button onClick={onClear} disabled={!text}>
            Clear
          </button>
        </div>
      </header>
      <pre
        ref={output}
        className="serial-output"
        aria-live="polite"
        onScroll={(event) => {
          const element = event.currentTarget;
          following.current = element.scrollTop + element.clientHeight >= element.scrollHeight - 4;
        }}
      >
        {text || (
          <span className="serial-empty">
            {choosing ? `What the program sends from ${shown?.name} shows here.` : 'What the program prints shows here.'}
          </span>
        )}
      </pre>
      {mismatch && (
        <p className="serial-baud-note" role="status">
          {mismatch}
        </p>
      )}
      <form
        className="serial-send"
        onSubmit={(event) => {
          event.preventDefault();
          onSend(line + lineEnding);
          setLine('');
        }}
      >
        <input
          aria-label="Text to send"
          placeholder={
            running
              ? (sendHint ?? (choosing ? `Text to send to ${shown?.name}` : 'Text to send to the program'))
              : 'Run a program to send it text'
          }
          value={line}
          disabled={!running}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setLine(event.target.value)}
        />
        <select aria-label="Line ending" value={lineEnding} onChange={(event) => onLineEnding(event.target.value)}>
          {LINE_ENDINGS.map((ending) => (
            <option key={ending.name} value={ending.text}>
              {ending.name}
            </option>
          ))}
        </select>
        {!usb && (
          <select aria-label="Baud rate" value={baud} onChange={(event) => onBaud(Number(event.target.value))}>
            {BAUD_RATES.map((rate) => (
              <option key={rate} value={rate}>
                {rate} baud
              </option>
            ))}
          </select>
        )}
        <button type="submit" disabled={!running}>
          Send
        </button>
      </form>
    </section>
  );
}

/** How far a UART's rate can be from another's and still read it: about 2 % each way, as real ones are made. */
const RATE_TOLERANCE = 0.025;

/**
 * What the monitor says when the program's port runs at `program` baud and it reads at `monitor`, or null if they
 * match: the standard rate nearest the program's, which a chip's clock can make only roughly (9615 for 9600).
 */
export function rateMismatch(program: number, monitor: number): string | null {
  if (Math.abs(program / monitor - 1) <= RATE_TOLERANCE) return null;
  const nearest = BAUD_RATES.reduce((best, rate) => (Math.abs(rate / program - 1) < Math.abs(best / program - 1) ? rate : best));
  const close = Math.abs(nearest / program - 1) <= RATE_TOLERANCE;
  const rate = close ? `${nearest} baud` : `about ${Math.round(program)} baud`;
  const choose = close ? ` Choose ${nearest} baud here.` : '';
  return `The program’s serial port runs at ${rate}, and the monitor at ${monitor}, so what goes each way comes out garbled, as on a real board.${choose}`;
}
