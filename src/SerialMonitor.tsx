import { useLayoutEffect, useRef, useState } from 'react';

interface Props {
  /** What the program has sent so far. */
  text: string;
  /** Whether a program is running, so it can be sent text. */
  running: boolean;
  onSend: (text: string) => void;
  onClear: () => void;
}

/**
 * What the program sends from its serial port (Serial.print, or a flowchart's Print block), and a box to send it a
 * line of text, as Arduino's serial monitor does.
 */
export function SerialMonitor({ text, running, onSend, onClear }: Props) {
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
          // Sent with a newline at the end, as Arduino's serial monitor does by default.
          onSend(`${line}\n`);
          setLine('');
        }}
      >
        <input
          aria-label="Text to send"
          placeholder={running ? 'Text to send to the program' : 'Run a program to send it text'}
          value={line}
          disabled={!running}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setLine(event.target.value)}
        />
        <button type="submit" disabled={!running}>
          Send
        </button>
      </form>
    </section>
  );
}
