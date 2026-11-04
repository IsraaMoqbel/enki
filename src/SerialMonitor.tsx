import { useLayoutEffect, useRef, useState } from 'react';

/** What the monitor can end each line it sends with, as in Arduino's serial monitor. */
export const LINE_ENDINGS = [
  { text: '', name: 'No line ending' },
  { text: '\n', name: 'Newline' },
  { text: '\r', name: 'Carriage return' },
  { text: '\r\n', name: 'Both NL & CR' },
];

interface Props {
  /** What the program has sent so far. */
  text: string;
  /** Whether a program is running, so it can be sent text. */
  running: boolean;
  /** What each line sent ends with (see LINE_ENDINGS). */
  lineEnding: string;
  onLineEnding: (ending: string) => void;
  onSend: (text: string) => void;
  onClear: () => void;
  /** What the box to send text says while a program runs, if not that it sends text to the program. */
  sendHint?: string;
}

/**
 * What the program sends from its serial port (Serial.print, or a flowchart's Print block), and a box to send it a
 * line of text, as Arduino's serial monitor does.
 */
export function SerialMonitor({ text, running, lineEnding, onLineEnding, onSend, onClear, sendHint }: Props) {
  const [line, setLine] = useState('');
  const output = useRef<HTMLPreElement>(null);
  // Follows new output while scrolled to the bottom; scrolling up to read stops that until scrolled back down.
  const following = useRef(true);

  useLayoutEffect(() => {
    const element = output.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [text]);

  return (
    <section className="serial" aria-label="Serial monitor">
      <header>
        <h2>Serial monitor</h2>
        <button onClick={onClear} disabled={!text}>
          Clear
        </button>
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
        {text || <span className="serial-empty">What the program prints shows here.</span>}
      </pre>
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
          placeholder={running ? (sendHint ?? 'Text to send to the program') : 'Run a program to send it text'}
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
        <button type="submit" disabled={!running}>
          Send
        </button>
      </form>
    </section>
  );
}
