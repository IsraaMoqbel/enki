import { useState } from 'react';
import { BOARD_IDS, type BoardId, type Diagnostic } from '../shared/compileApi';
import { unlockSound } from './audio/sound';
import { BoardView } from './BoardView';
import { compileSketch } from './compiler';
import { CodeEditor } from './editor/CodeEditor';
import { EXAMPLES, STARTER, type Example } from './examples/examples';
import { FlowchartEditor } from './flowchart/FlowchartEditor';
import { EMPTY_FLOWCHART, type Flowchart } from './flowchart/model';
import { PartCard } from './parts/PartCard';
import { PART_TYPES, fitPartToBoard, newPart } from './parts/partTypes';
import type { PartConfig, PartKind } from './parts/types';
import type { PinName } from './sim/board';
import { BOARDS, type BoardModel } from './sim/boards';
import { useCircuit, type Program } from './sim/useCircuit';

type Status = 'idle' | 'compiling' | 'running' | 'failed';

// New parts avoid pins 0 and 1, which every Arduino uses for Serial.
const SERIAL_PINS = ['0', '1'];

export function App() {
  const [boardId, setBoardId] = useState<BoardId>('uno');
  const [example, setExample] = useState<Example>(STARTER);
  // Changing this reopens the editor with the example's sketch.
  const [editorKey, setEditorKey] = useState(0);
  const [source, setSource] = useState(STARTER.sketch);
  const [view, setView] = useState<'code' | 'flowchart'>('code');
  const [flowchart, setFlowchart] = useState<Flowchart>(EMPTY_FLOWCHART);
  const [parts, setParts] = useState<PartConfig[]>(STARTER.parts);
  const [status, setStatus] = useState<Status>('idle');
  const [program, setProgram] = useState<Program | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  const circuit = useCircuit(program, parts);
  const board = BOARDS[boardId];
  const pinUsers = countPinUsers(parts, board);
  const sharedPins = new Set([...pinUsers].filter(([, users]) => users > 1).map(([pin]) => pin));

  async function run() {
    unlockSound();
    setProgram(null);
    setStatus('compiling');
    setProblem(null);
    try {
      const result = await compileSketch(source, boardId);
      setDiagnostics(result.diagnostics);
      if (result.ok) {
        setProgram({ board: boardId, hex: result.hex });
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

  function changeBoard(id: BoardId) {
    // The running program was compiled for the old board.
    stop();
    setBoardId(id);
    setParts(parts.map((part) => fitPartToBoard(part, BOARDS[id].pins)));
  }

  function openExample(id: string) {
    const next = EXAMPLES.find((e) => e.id === id);
    if (!next) return;
    const edited = source !== example.sketch;
    if (edited && !confirm('Replace your sketch and parts with this example?')) return;
    stop();
    setExample(next);
    setSource(next.sketch);
    setParts(next.parts.map((part) => fitPartToBoard(part, board.pins)));
    setDiagnostics([]);
    setEditorKey((key) => key + 1);
  }

  function addPart(kind: PartKind) {
    setParts([...parts, newPart(kind, board.pins, new Set([...SERIAL_PINS, ...pinUsers.keys()]))]);
  }

  const errors = diagnostics.filter((d) => d.severity === 'error');

  return (
    <main>
      <header>
        <h1>Enki</h1>
        <p>Write an Arduino sketch, connect parts, then click Run.</p>
      </header>

      <div className="toolbar">
        <label>
          Board{' '}
          <select value={boardId} onChange={(event) => changeBoard(event.target.value as BoardId)}>
            {BOARD_IDS.map((id) => (
              <option key={id} value={id}>
                {BOARDS[id].name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Example{' '}
          <select value={example.id} onChange={(event) => openExample(event.target.value)}>
            {EXAMPLES.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
        {status === 'running' ? (
          <button className="primary" onClick={stop}>
            Stop
          </button>
        ) : (
          <button className="primary" onClick={run} disabled={status === 'compiling'}>
            {status === 'compiling' ? 'Compiling…' : 'Run'}
          </button>
        )}
        <span className="status">
          {status === 'running' ? `Chip time: ${circuit.simSeconds.toFixed(2)} s` : STATUS_TEXT[status]}
        </span>
        <label className="sound">
          <input type="checkbox" checked={soundOn} onChange={(event) => setSoundOn(event.target.checked)} /> Sound
        </label>
      </div>

      <div className="workspace">
        <section className="code">
          <div className="tabs" role="tablist" aria-label="Program">
            {(['code', 'flowchart'] as const).map((tab) => (
              <button key={tab} role="tab" aria-selected={view === tab} onClick={() => setView(tab)}>
                {tab === 'code' ? 'Code' : 'Flowchart'}
              </button>
            ))}
          </div>
          {view === 'flowchart' ? (
            <>
              <p className="tab-note">Flowcharts can’t run yet: Run uses the sketch in the Code tab.</p>
              <FlowchartEditor chart={flowchart} onChange={setFlowchart} pins={board.pins} />
            </>
          ) : (
            // Reopens with the current sketch after the Flowchart tab; editorKey changes when an example loads.
            <CodeEditor key={editorKey} initialValue={source} onChange={setSource} diagnostics={diagnostics} />
          )}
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
          <div className="board">
            <BoardView board={boardId} led13={circuit.led13} powered={program !== null} />
          </div>

          <div className="parts">
            {parts.map((part) => (
              <PartCard
                key={part.id}
                part={part}
                board={board}
                output={circuit.outputs.get(part.id)}
                sharedPins={sharedPins}
                soundOn={soundOn}
                onChange={(changed) => setParts(parts.map((p) => (p.id === part.id ? changed : p)))}
                onInput={(value) => circuit.setInput(part.id, value)}
                onRemove={() => setParts(parts.filter((p) => p.id !== part.id))}
              />
            ))}
          </div>

          <div className="add-part">
            <span>Add</span>
            {Object.values(PART_TYPES).map((type) => (
              <button key={type.kind} onClick={() => addPart(type.kind)}>
                + {type.name}
              </button>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}

const STATUS_TEXT: Record<Exclude<Status, 'running'>, string> = {
  idle: 'Stopped',
  compiling: 'Compiling on the server…',
  failed: 'Did not compile',
};

/** How many parts use each board pin. An I2C part uses the board's SDA and SCL pins. */
function countPinUsers(parts: readonly PartConfig[], board: BoardModel): Map<PinName, number> {
  const users = new Map<PinName, number>();
  for (const part of parts) {
    const pins = part.kind === 'lcd' ? [board.i2c.sda, board.i2c.scl] : Object.values(part.pins);
    for (const pin of new Set(pins)) users.set(pin, (users.get(pin) ?? 0) + 1);
  }
  return users;
}
