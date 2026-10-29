import { useMemo, useState } from 'react';
import { BOARD_IDS, type BoardId, type Diagnostic, type PicBoardId } from '../shared/compileApi';
import { unlockSound } from './audio/sound';
import { BoardView } from './BoardView';
import { ProjectMenu } from './ProjectMenu';
import { compileSketch } from './compiler';
import { CodeEditor } from './editor/CodeEditor';
import { EXAMPLES, exampleOn, examplesFor, picStarter, type Example } from './examples/examples';
import { generateArduino } from './flowchart/codegen';
import { generatePic } from './flowchart/picCodegen';
import { FlowchartEditor } from './flowchart/FlowchartEditor';
import { changePins, renameVariable, type Flowchart } from './flowchart/model';
import { mergeProblems, placeCompileErrors, problemCount, validateChart, type ChartProblems } from './flowchart/validate';
import { PartCard } from './parts/PartCard';
import { PART_TYPES, fitPartToBoard, newPart } from './parts/partTypes';
import type { PartConfig, PartKind } from './parts/types';
import type { PinName } from './sim/board';
import { SerialMonitor } from './SerialMonitor';
import { BOARDS, samePin, serialPins, type BoardModel } from './sim/boards';
import { useCircuit, type Program } from './sim/useCircuit';
import type { Project } from './project';

type Status = 'idle' | 'compiling' | 'running' | 'failed';

/** An example as it was opened, so the app can tell whether it has been changed since. */
interface OpenedExample extends ReturnType<typeof exampleOn> {
  example: Example;
}

const FIRST: OpenedExample = { example: EXAMPLES[0], ...exampleOn(EXAMPLES[0], BOARDS.uno) };

export function App() {
  const [boardId, setBoardId] = useState<BoardId>('uno');
  // The example last opened; null after opening a project of your own, or moving to a board the example isn't for.
  const [opened, setOpened] = useState<OpenedExample | null>(FIRST);
  // What Save calls the project's file.
  const [projectName, setProjectName] = useState(FIRST.example.name);
  // Changing this reopens the editor with the example's sketch.
  const [editorKey, setEditorKey] = useState(0);
  // The Code tab's program for the Arduino boards and for each PIC chip, so switching boards keeps them all.
  const [sources, setSources] = useState<Record<string, string>>({ arduino: FIRST.code });
  const [view, setView] = useState<'code' | 'flowchart'>(FIRST.example.flowchart ? 'flowchart' : 'code');
  const [flowchart, setFlowchart] = useState<Flowchart>(FIRST.flowchart);
  const [parts, setParts] = useState<PartConfig[]>(FIRST.parts);
  const [status, setStatus] = useState<Status>('idle');
  const [program, setProgram] = useState<Program | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  // The compiler's errors in code made from the flowchart, shown on blocks until the flowchart changes.
  const [compileErrors, setCompileErrors] = useState<{ chart: Flowchart; problems: ChartProblems } | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  // Flowchart blocks to pause before, by block id.
  const [breakpoints, setBreakpoints] = useState<ReadonlySet<string>>(new Set());
  const circuit = useCircuit(program, parts, breakpoints);
  const paused = circuit.debug?.mode === 'paused';
  const board = BOARDS[boardId];
  const arduino = board.language === 'arduino';
  const pic = arduino ? undefined : (boardId as PicBoardId);
  const sourceKey = pic ?? 'arduino';
  const source = sources[sourceKey] ?? (pic ? picStarter(pic) : '');
  const setSource = (text: string) => setSources((old) => ({ ...old, [sourceKey]: text }));
  const examples = examplesFor(boardId);
  const edited = !opened || flowchart !== opened.flowchart || parts !== opened.parts || source !== opened.code;
  // A flowchart runs in debug mode, so its running block shows and it can pause, step and stop at breakpoints.
  const debugCode = () =>
    pic
      ? generatePic(flowchart, parts, { pins: board.pins, chip: pic, debug: true })
      : generateArduino(flowchart, parts, { pins: board.pins, debug: true });
  const pinUsers = countPinUsers(parts, board);
  const sharedPins = new Set([...pinUsers].filter(([, users]) => users > 1).map(([pin]) => pin));
  const chartProblems = useMemo(
    () => validateChart(flowchart, board, parts),
    [flowchart, board, parts],
  );
  const shownProblems =
    compileErrors?.chart === flowchart ? mergeProblems(chartProblems, compileErrors.problems) : chartProblems;
  const generated = useMemo(
    () =>
      pic
        ? generatePic(flowchart, parts, { pins: board.pins, chip: pic })
        : generateArduino(flowchart, parts, { pins: board.pins }),
    [pic, flowchart, parts, board],
  );

  /** Compiles and runs what's in the open tab: the sketch, or the code made from the flowchart. */
  async function run() {
    unlockSound();
    setProgram(null);
    setProblem(null);
    setCompileErrors(null);
    if (view === 'flowchart' && problemCount(chartProblems) > 0) {
      const count = problemCount(chartProblems);
      setStatus('failed');
      setProblem(`Fix the ${count === 1 ? 'problem' : `${count} problems`} marked in red first.`);
      return;
    }
    setStatus('compiling');
    const debug = view === 'flowchart' ? debugCode() : null;
    try {
      const result = await compileSketch(debug?.code ?? source, boardId, debug !== null);
      // The Code tab's editor marks errors at their lines; in code made from a flowchart they go on blocks instead.
      setDiagnostics(debug ? [] : result.diagnostics);
      if (result.ok) {
        const variables = flowchart.variables.map((v) => ({ name: v.name, type: v.type, location: result.symbols?.[v.name] }));
        setProgram({ board: boardId, hex: result.hex, debug: debug ? { blockIds: debug.blockIds, variables } : undefined });
        setStatus('running');
      } else {
        setStatus('failed');
        if (debug) {
          // Errors in a block's code show on the block. Anything else (such as running out of memory) shows as the
          // compiler's output.
          const placed = placeCompileErrors(result.diagnostics, debug.lineOwners, flowchart, result.output);
          setCompileErrors({ chart: flowchart, problems: placed.problems });
          const onBlocks = problemCount(placed.problems) > 0 && !placed.unplaced.length;
          setProblem(onBlocks ? 'The compiler found a problem in the flowchart. It’s marked in red.' : result.output);
        } else if (!result.diagnostics.length) {
          // Errors with a line show in the editor; anything else, such as a linker error, as the compiler's output.
          setProblem(result.output);
        }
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
    const to = BOARDS[id];
    // An example that hasn't been changed opens again for the new board, in its version for it if it has one.
    const same = opened && !edited ? examplesFor(id).find((e) => e.id === opened.example.id) : undefined;
    if (same) {
      loadExample(same, to);
    } else {
      // Parts and Set pin blocks keep their Arduino pin number where the new board has it: 2 on an Uno is PB2 on an
      // ATtiny85. Parts with no such pin (moving to or from a PIC) spread over free pins, away from the serial port's.
      const taken = new Set(serialPins(to));
      setParts(parts.map((part) => fitPartToBoard(part, to.pins, board.pins, taken)));
      setFlowchart((chart) => changePins(chart, (pin) => samePin(pin, board.pins, to.pins) ?? pin));
      setOpened(null);
    }
    if (same || to.language !== 'arduino' || !arduino) {
      // The editor shows the new board's program.
      setEditorKey((key) => key + 1);
      setDiagnostics([]);
    }
  }

  /** Makes `example` the project, on `to`. */
  function loadExample(example: Example, to: BoardModel) {
    const loaded = exampleOn(example, to);
    setOpened({ example, ...loaded });
    setFlowchart(loaded.flowchart);
    setParts(loaded.parts);
    setSources((old) => ({ ...old, [to.language === 'c' ? to.id : 'arduino']: loaded.code }));
    setBreakpoints(new Set());
    setCompileErrors(null);
    setProjectName(example.name);
  }

  function openExample(id: string) {
    const next = examples.find((e) => e.id === id);
    if (!next) return;
    if (edited && !confirm('Replace your program, flowchart and parts with this example?')) return;
    stop();
    loadExample(next, board);
    setView(next.flowchart ? 'flowchart' : 'code');
    setDiagnostics([]);
    setEditorKey((key) => key + 1);
  }

  /** Replaces everything with a project from a file or a shared link. */
  function openProject(next: Project, name: string) {
    stop();
    setBoardId(next.board);
    setView(next.view);
    setFlowchart(next.flowchart);
    setParts(next.parts);
    setSources(next.code);
    setBreakpoints(new Set());
    setDiagnostics([]);
    setCompileErrors(null);
    setOpened(null);
    setProjectName(name);
    setEditorKey((key) => key + 1);
  }

  function addPart(kind: PartKind) {
    const names = new Set(parts.map((part) => part.name));
    setParts([...parts, newPart(kind, board.pins, new Set([...serialPins(board), ...pinUsers.keys()]), names)]);
  }

  const errors = diagnostics.filter((d) => d.severity === 'error');

  return (
    <main>
      <header>
        <h1>Enki</h1>
        <p>
          {arduino
            ? 'Build a flowchart or write an Arduino sketch, connect parts, then click Run.'
            : 'Build a flowchart or write a C program for the chip, connect parts, then click Run.'}
        </p>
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
          <select value={opened?.example.id ?? ''} onChange={(event) => openExample(event.target.value)}>
            {!opened && (
              <option value="" disabled>
                Choose…
              </option>
            )}
            {[
              ['Flowcharts', examples.filter((e) => e.flowchart)] as const,
              [arduino ? 'Arduino sketches' : 'C programs', examples.filter((e) => !e.flowchart)] as const,
            ].map(([label, group]) => (
              <optgroup key={label} label={label}>
                {group.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <ProjectMenu
          project={() => ({ board: boardId, view, flowchart, parts, code: sources })}
          name={projectName}
          onOpen={openProject}
        />
        {status === 'running' ? (
          <button className="primary" onClick={stop}>
            Stop
          </button>
        ) : (
          <button className="primary" onClick={run} disabled={status === 'compiling'}>
            {status === 'compiling' ? 'Compiling…' : 'Run'}
          </button>
        )}
        {status === 'running' && circuit.debug && (
          <span className="debug-controls">
            {paused ? <button onClick={circuit.resume}>Continue</button> : <button onClick={circuit.pause}>Pause</button>}
            <button onClick={circuit.step} title="Run the highlighted block, then pause before the next one">
              Step
            </button>
          </span>
        )}
        <span className="status">
          {status === 'running'
            ? `${paused ? 'Paused · ' : ''}Chip time: ${circuit.simSeconds.toFixed(2)} s`
            : STATUS_TEXT[status]}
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
          <p className="tab-note">
            Run runs the {view === 'flowchart' ? 'flowchart' : arduino ? 'sketch' : 'C program'} below.
          </p>
          {view === 'flowchart' ? (
            <FlowchartEditor
              chart={flowchart}
              onChange={setFlowchart}
              pins={board.pins}
              parts={parts}
              problems={shownProblems}
              code={generated.code}
              codeLanguage={arduino ? 'Arduino' : 'C'}
              running={
                circuit.debug && { block: circuit.debug.current, paused, variables: circuit.debug.variables }
              }
              breakpoints={breakpoints}
              onToggleBreakpoint={(id) =>
                setBreakpoints((old) => {
                  const next = new Set(old);
                  if (!next.delete(id)) next.add(id);
                  return next;
                })
              }
            />
          ) : (
            // Reopens with the current sketch after the Flowchart tab; editorKey changes when an example loads.
            <CodeEditor key={editorKey} initialValue={source} onChange={setSource} diagnostics={diagnostics} />
          )}
          {status === 'failed' && (
            <div className="problems" role="alert">
              {view === 'code' && errors.map((d) => (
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
            <BoardView board={boardId} led13={circuit.led13} powered={program !== null} levels={circuit.levels} />
          </div>

          <div className="parts">
            {parts.map((part) => (
              <PartCard
                key={part.id}
                part={part}
                board={board}
                output={circuit.outputs.get(part.id)}
                sharedPins={sharedPins}
                nameProblem={chartProblems.parts.get(part.id)}
                soundOn={soundOn && !paused}
                onChange={(changed) => setParts(parts.map((p) => (p.id === part.id ? changed : p)))}
                onRename={(from, to) => setFlowchart((chart) => renameVariable(chart, from, to))}
                onInput={(value) => circuit.setInput(part.id, value)}
                onRemove={() => setParts(parts.filter((p) => p.id !== part.id))}
              />
            ))}
          </div>

          <div className="add-part">
            <span>Add</span>
            {Object.values(PART_TYPES).map((type) => {
              const noI2c = type.kind === 'lcd' && !board.i2c;
              const noPin = type.pins.some((partPin) => !board.pins.some(partPin.fits));
              return (
                <button
                  key={type.kind}
                  onClick={() => addPart(type.kind)}
                  disabled={noI2c || noPin}
                  title={
                    noI2c
                      ? `${board.name} has no I2C, which the LCD needs`
                      : noPin
                        ? `${board.name} has no pin that fits a ${type.name.toLowerCase()}`
                        : undefined
                  }
                >
                  + {type.name}
                </button>
              );
            })}
          </div>

          {board.serial && (
            <SerialMonitor
              text={circuit.serial}
              running={status === 'running'}
              onSend={circuit.sendSerial}
              onClear={circuit.clearSerial}
            />
          )}
        </section>
      </div>
    </main>
  );
}

const STATUS_TEXT: Record<Exclude<Status, 'running'>, string> = {
  idle: 'Stopped',
  compiling: 'Compiling on the server…',
  failed: 'Couldn’t run',
};

/** How many parts use each board pin. An I2C part uses the board's SDA and SCL pins. */
function countPinUsers(parts: readonly PartConfig[], board: BoardModel): Map<PinName, number> {
  const users = new Map<PinName, number>();
  for (const part of parts) {
    const pins = part.kind === 'lcd' ? (board.i2c ? [board.i2c.sda, board.i2c.scl] : []) : Object.values(part.pins);
    for (const pin of new Set(pins)) users.set(pin, (users.get(pin) ?? 0) + 1);
  }
  return users;
}
