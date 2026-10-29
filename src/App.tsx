import { useState } from 'react';
import { BOARD_IDS, type BoardId, type Diagnostic } from '../shared/compileApi';
import { unlockSound } from './audio/sound';
import { BoardView } from './BoardView';
import { compileSketch } from './compiler';
import { CodeEditor } from './editor/CodeEditor';
import { STARTER_PARTS, STARTER_SKETCH } from './examples/starter';
import { PartCard } from './parts/PartCard';
import { PART_TYPES } from './parts/partTypes';
import type { PartConfig, PartKind } from './parts/types';
import type { PinInfo } from './sim/board';
import { BOARDS } from './sim/boards';
import { useCircuit, type Program } from './sim/useCircuit';

type Status = 'idle' | 'compiling' | 'running' | 'failed';

export function App() {
  const [boardId, setBoardId] = useState<BoardId>('uno');
  const [source, setSource] = useState(STARTER_SKETCH);
  const [parts, setParts] = useState<PartConfig[]>(STARTER_PARTS);
  const [status, setStatus] = useState<Status>('idle');
  const [program, setProgram] = useState<Program | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  const circuit = useCircuit(program, parts);
  const board = BOARDS[boardId];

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
    setParts(parts.map((part) => movePartToFit(part, BOARDS[id].pins)));
  }

  function addPart(kind: PartKind) {
    const pin = board.pins.find(PART_TYPES[kind].fits)!.name;
    setParts([...parts, { id: crypto.randomUUID(), kind, pin, ...(kind === 'potentiometer' && { value: 512 }) }]);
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
          <CodeEditor initialValue={STARTER_SKETCH} onChange={setSource} diagnostics={diagnostics} />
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
                pins={board.pins}
                output={circuit.outputs.get(part.id) ?? 0}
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

/** Keeps a part's pin if the board has it and the part fits it, else moves it to the first pin that fits. */
function movePartToFit(part: PartConfig, pins: readonly PinInfo[]): PartConfig {
  const fits = PART_TYPES[part.kind].fits;
  if (pins.some((pin) => pin.name === part.pin && fits(pin))) return part;
  return { ...part, pin: pins.find(fits)!.name };
}
