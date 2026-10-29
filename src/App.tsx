import '@wokwi/elements';
import { useState } from 'react';
import type { Diagnostic } from '../shared/compileApi';
import { compileSketch } from './compiler';
import { CodeEditor } from './editor/CodeEditor';
import { useUno, type Program } from './sim/useUno';

const BLINK = `void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;

type Status = 'idle' | 'compiling' | 'running' | 'failed';

export function App() {
  const [source, setSource] = useState(BLINK);
  const [status, setStatus] = useState<Status>('idle');
  const [program, setProgram] = useState<Program | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const uno = useUno(program);

  async function run() {
    setProgram(null);
    setStatus('compiling');
    setProblem(null);
    try {
      const result = await compileSketch(source, 'uno');
      setDiagnostics(result.diagnostics);
      if (result.ok) {
        setProgram({ hex: result.hex });
        setStatus('running');
      } else {
        setStatus('failed');
        // Errors with a line show in the editor; anything else (like a linker error) shows as raw output.
        if (!result.diagnostics.length) setProblem(result.output);
      }
    } catch (error) {
      setDiagnostics([]);
      setStatus('failed');
      setProblem((error as Error).message);
    }
  }

  function stop() {
    setProgram(null);
    setStatus('idle');
  }

  const errors = diagnostics.filter((d) => d.severity === 'error');

  return (
    <main>
      <header>
        <h1>Enki</h1>
        <p>Write an Arduino sketch, then click Run.</p>
      </header>

      <div className="workspace">
        <section className="code">
          <CodeEditor initialValue={BLINK} onChange={setSource} diagnostics={diagnostics} />
          {status === 'failed' && (
            <div className="problems" role="alert">
              {errors.map((d) => (
                <p key={`${d.line}:${d.column}:${d.message}`}>
                  <strong>Line {d.line}:</strong> {d.message}
                </p>
              ))}
              {problem && <pre>{problem}</pre>}
            </div>
          )}
        </section>

        <section className="bench">
          <wokwi-arduino-uno led13={uno.led13} ledPower={program !== null} />
          <wokwi-led color="red" value={uno.led13} label="Pin 13" />
        </section>
      </div>

      <div className="controls">
        {status === 'running' ? (
          <button onClick={stop}>Stop</button>
        ) : (
          <button onClick={run} disabled={status === 'compiling'}>
            {status === 'compiling' ? 'Compiling…' : 'Run'}
          </button>
        )}
        <span>{status === 'running' ? `Chip time: ${uno.simSeconds.toFixed(2)} s` : STATUS_TEXT[status]}</span>
      </div>
    </main>
  );
}

const STATUS_TEXT: Record<Exclude<Status, 'running'>, string> = {
  idle: 'Stopped',
  compiling: 'Compiling on the server…',
  failed: 'Did not compile',
};
