import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BOARD_IDS,
  type BoardId,
  type CompiledBoardId,
  type Diagnostic,
  type PicBoardId,
  type VariableLocation,
} from '../shared/compileApi';
import { librariesFor } from '../shared/libraries';
import { MAIN_FILE, fileNameProblem, type ProgramFile } from '../shared/programFiles';
import { unlockSound } from './audio/sound';
import { BoardView } from './BoardView';
import { Canvas } from './canvas/Canvas';
import { movedTo } from './canvas/bends';
import { boardSize, clearOfBoard, dropSpot, placeParts } from './canvas/layout';
import { boardPinSpots, partFrame } from './canvas/pins';
import { aroundBoard } from './canvas/routing';
import { ProjectMenu } from './ProjectMenu';
import { compileSketch } from './compiler';
import { CodeEditor, type CodeEditorHandle } from './editor/CodeEditor';
import { FileTabs } from './editor/FileTabs';
import { takeChartCode } from './editor/fromFlowchart';
import { LibraryList } from './editor/LibraryList';
import { newFileText } from './editor/newFile';
import { pwmClashes } from './editor/pwmClashes';
import { softwareRxPins } from './editor/softwareRx';
import { softwarePorts } from './editor/sketchCode';
import { timerClashes } from './editor/timerClashes';
import { WatchPanel } from './editor/WatchPanel';
import { EXAMPLES, PICO_BLINK, exampleOn, examplesFor, picStarter, type Example } from './examples/examples';
import { generateArduino, type LineOwner } from './flowchart/codegen';
import { generatePic } from './flowchart/picCodegen';
import { generatePython } from './flowchart/pythonCodegen';
import { FlowchartEditor } from './flowchart/FlowchartEditor';
import { EMPTY_FLOWCHART, changePins, renameVariable, type Flowchart } from './flowchart/model';
import {
  mergeProblems,
  placeCompileErrors,
  placeProgramError,
  problemCount,
  validateChart,
  type ChartProblems,
} from './flowchart/validate';
import { KeyboardBox, MouseBox } from './KeyboardMouse';
import { PartSettings } from './parts/PartSettings';
import { PartVisual, partReading } from './parts/PartVisual';
import { PIN_WIRING, usesI2c } from './parts/lcd';
import {
  PART_TYPES,
  boardPinsUsed,
  fitPartToBoard,
  fitsOnBoard,
  isWired,
  keepWireLooks,
  newPart,
  partPins,
  pinMisfit,
  withoutBends,
} from './parts/partTypes';
import type { PartConfig, PartKind, Point, WireLook } from './parts/types';
import type { PinName } from './sim/board';
import { SerialMonitor } from './SerialMonitor';
import { BOARDS, samePin, serialPins, serialPinsKeptFree, serialPorts, type BoardModel, type SoftwarePort } from './sim/boards';
import { globalVariables } from './sim/declarations';
import { loadPico } from './sim/pico/appAssets';
import { pythonDebugInfo } from './sim/pico/codeLines';
import { pythonProgramHex } from './sim/pico/flash';
import { programError } from './sim/pico/traceback';
import { MONITOR_BAUD } from './sim/uart';
import { useCircuit, type Program } from './sim/useCircuit';
import { change, editingGroup, redo, startHistory, undo, watchEditing, type History } from './history';
import { keepEeproms, keepProject, keptEeproms, keptProject, type Project } from './project';

type Status = 'idle' | 'compiling' | 'running' | 'failed';

/** An example as it was opened, so the app can tell whether it has been changed since. */
interface OpenedExample extends ReturnType<typeof exampleOn> {
  example: Example;
}

/**
 * What Undo and Redo step through: the board, flowchart and parts, and the example they were opened from (null after
 * opening a project of your own, or moving to a board the example isn't for). The Code tab's editor has its own undo.
 */
interface Design {
  board: BoardId;
  flowchart: Flowchart;
  parts: PartConfig[];
  opened: OpenedExample | null;
}

const FIRST: OpenedExample = { example: EXAMPLES[0], ...exampleOn(EXAMPLES[0], BOARDS.uno) };

/** Which of the Code tab's programs a board shows: the Arduino boards share one, and each PIC and the Pico has its own. */
const codeKey = (board: BoardModel) => (board.language === 'arduino' ? 'arduino' : board.id);

/** What the app opens with: the project this browser kept, or else the first example on the Uno. */
function startingProject() {
  const kept = keptProject();
  if (!kept) {
    const design: Design = { board: 'uno', flowchart: FIRST.flowchart, parts: FIRST.parts, opened: FIRST };
    const view = FIRST.example.flowchart ? 'flowchart' : 'code';
    const eeproms = new Map<BoardId, Uint8Array>();
    return { design, view, sources: { arduino: FIRST.code }, files: {}, name: FIRST.example.name, eeproms } as const;
  }
  const { project, name, example, edited } = kept;
  const board = BOARDS[project.board];
  const from = examplesFor(project.board).find((e) => e.id === example);
  // An example left unchanged is as it was opened; a changed one is compared with the example itself.
  const opened: OpenedExample | null = !from
    ? null
    : edited
      ? { example: from, ...exampleOn(from, board) }
      : { example: from, flowchart: project.flowchart, parts: project.parts, code: project.code[codeKey(board)] ?? '' };
  const design: Design = { board: project.board, flowchart: project.flowchart, parts: project.parts, opened };
  // Kept beside the project, so only with it: they're what its programs wrote.
  const eeproms = keptEeproms((id) => BOARDS[id].eepromBytes);
  return { design, view: project.view, sources: project.code, files: project.files, name, eeproms };
}

/** What SPI.transfer does with each of its pins, for the note on a part's pin wired to one. */
const SPI_USE = { mosi: 'sends on it', miso: 'reads it', sck: 'clocks it' };

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

export function App() {
  const [start] = useState(startingProject);
  const [history, setHistory] = useState<History<Design>>(() => startHistory(start.design));
  const { board: boardId, flowchart, parts, opened } = history.present;
  // What Save calls the project's file.
  const [projectName, setProjectName] = useState(start.name);
  // Changing this reopens the editor with the example's sketch.
  const [editorKey, setEditorKey] = useState(0);
  // The Code tab's program for the Arduino boards and for each PIC chip, so switching boards keeps them all.
  const [sources, setSources] = useState<Record<string, string>>(start.sources);
  // The user's own files beside each of those programs (Project.files), and the one whose tab is open, if not the
  // program's.
  const [files, setFiles] = useState<Record<string, ProgramFile[]>>(start.files);
  const [openFile, setOpenFile] = useState<string | null>(null);
  // Whether the Code tab lists the libraries a sketch can include, and the editor that Include adds to.
  const [librariesOpen, setLibrariesOpen] = useState(false);
  const editor = useRef<CodeEditorHandle>(null);
  const [view, setView] = useState<'code' | 'flowchart'>(start.view);
  const [status, setStatus] = useState<Status>('idle');
  // The tab whose program last ran, or tried to: why it couldn't run shows only there.
  const [ranView, setRanView] = useState(view);
  const [program, setProgram] = useState<Program | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  // The compiler's errors in code made from the flowchart, shown on blocks until the flowchart changes.
  const [compileErrors, setCompileErrors] = useState<{ chart: Flowchart; problems: ChartProblems } | null>(null);
  // The flowchart the Pico's program was made from, and what wrote each line of it, to put MicroPython's errors on its
  // blocks. Null while the Code tab's program runs.
  const [ranChart, setRanChart] = useState<{ chart: Flowchart; lineOwners: readonly (LineOwner | undefined)[] } | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  // What the serial monitor ends each line it sends with; a newline, as Arduino's monitor does at first.
  const [lineEnding, setLineEnding] = useState('\n');
  // The rate the serial monitor reads and sends at on each port it has been changed on, by the port's number; the rest
  // are at MONITOR_BAUD, as Arduino's monitor starts at.
  const [monitorBauds, setMonitorBauds] = useState<ReadonlyMap<number, number>>(new Map());
  // The serial port the monitor shows, by its number (serialPorts): 0 for Serial, 1 for Serial1.
  const [serialPort, setSerialPort] = useState(0);
  // The SoftwareSerial ports of the sketch run last, which the monitor shows, with what they sent, until another runs.
  const [ranSoftware, setRanSoftware] = useState<readonly SoftwarePort[]>([]);
  // Flowchart blocks to pause before, by block id.
  const [breakpoints, setBreakpoints] = useState<ReadonlySet<string>>(new Set());
  // Lines of the Code tab's programs to pause before, by the editor showing them (editorId).
  const [lineBreakpoints, setLineBreakpoints] = useState<Record<string, readonly number[]>>({});
  // The part on the canvas whose settings show.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // On a narrow screen, which of the program and the board shows; a wider one shows both side by side.
  const [pane, setPane] = useState<'program' | 'board'>('program');
  const board = BOARDS[boardId];
  const arduino = board.language === 'arduino';
  const python = board.language === 'python';
  const pic = board.language === 'c' ? (boardId as PicBoardId) : undefined;
  // The board's serial ports, with the running sketch's SoftwareSerial ports, and the one the monitor shows: Serial, on a
  // board without the one chosen before.
  const ports = serialPorts(board, ranSoftware);
  const shownPort = ports.some(({ number }) => number === serialPort) ? serialPort : 0;
  const sourceKey = codeKey(board);
  const starter = pic ? picStarter(pic) : python ? PICO_BLINK.code!(boardId) : '';
  const source = sources[sourceKey] ?? starter;
  const setSource = (text: string) => setSources((old) => ({ ...old, [sourceKey]: text }));
  const programFiles = files[sourceKey] ?? NO_FILES;
  const setProgramFiles = (change: (files: ProgramFile[]) => ProgramFile[]) =>
    setFiles((old) => ({ ...old, [sourceKey]: change(old[sourceKey] ?? NO_FILES) }));
  // The file open in the Code tab, if not the program; another board's files aren't this one's.
  const shownFile = programFiles.find((file) => file.name === openFile) ?? null;
  const mainFile = MAIN_FILE[board.language];
  // The Code tab's editor reopens with each board's program and each file, and when an example, file or link replaces
  // them.
  const programEditorId = `${editorKey}:${sourceKey}`;
  const editorId = shownFile ? `${programEditorId}:${shownFile.name}` : programEditorId;
  const editorBreakpoints = lineBreakpoints[editorId] ?? NO_LINES;
  // The running program's lines are those of the code it was compiled from; once the code changes, they aren't.
  const codeRunning = program?.code !== undefined && program.code.source === source && program.code.files === programFiles;
  // The breakpoints in the program's own file, and in each of the user's others.
  const programBreakpoints = lineBreakpoints[programEditorId] ?? NO_LINES;
  const runningBreakpoints = useMemo(
    () => new Set(codeRunning ? programBreakpoints : NO_LINES),
    [codeRunning, programBreakpoints],
  );
  const runningFileBreakpoints = useMemo(() => {
    if (!codeRunning) return new Map<string, ReadonlySet<number>>();
    return new Map(programFiles.map((file) => [file.name, new Set(lineBreakpoints[`${programEditorId}:${file.name}`])]));
  }, [codeRunning, programFiles, lineBreakpoints, programEditorId]);
  // Each board's data EEPROM, which programs write to and the next run starts with, for as long as the project is open,
  // and kept by the browser with it.
  const eeproms = useRef(start.eeproms);
  const circuit = useCircuit(program, parts, breakpoints, runningBreakpoints, runningFileBreakpoints, eeproms.current, monitorBauds);
  const paused = circuit.debug?.mode === 'paused';
  // Paused in one of the program's files, the Code tab shows that file, at the line; then the user can look at others.
  const pausedAt = paused && codeRunning ? `${circuit.debug!.file ?? ''}:${circuit.debug!.line}` : null;
  useEffect(() => {
    if (pausedAt !== null) setOpenFile(circuit.debug!.file);
  }, [pausedAt]);
  // Paused, no chip time passes; a step runs faster than real time. Either way a buzzer's sound would be wrong.
  const audible = soundOn && (!circuit.debug || circuit.debug.mode === 'running');
  const pausedLine = codeRunning && paused ? circuit.debug?.line : null;
  const examples = examplesFor(boardId);
  const edited =
    !opened || flowchart !== opened.flowchart || parts !== opened.parts || source !== opened.code || programFiles.length > 0;
  // A flowchart runs in debug mode, so its running block shows and it can pause, step and stop at breakpoints.
  const debugCode = () =>
    python
      ? generatePython(flowchart, parts, { pins: board.pins, debug: true })
      : pic
        ? generatePic(flowchart, parts, { pins: board.pins, chip: pic, debug: true })
        : generateArduino(flowchart, parts, { pins: board.pins, debug: true, usbSerial: board.serial === 'usb' });
  const pinUsers = countPinUsers(parts, board);
  const sharedPins = new Set([...pinUsers].filter(([, users]) => users > 1).map(([pin]) => pin));
  const chartProblems = useMemo(
    () => validateChart(flowchart, board, parts),
    [flowchart, board, parts],
  );
  const size = useMemo(() => boardSize(board), [board]);
  const boardSpots = useMemo(() => boardPinSpots(board), [board]);
  // Parts Enki places go in the order of the board pins they're wired to, round the board, so their wires don't cross.
  const rankByPin = useMemo(() => {
    return (part: PartConfig) => {
      const pin = boardPinsUsed(part, board).find((name) => boardSpots.has(name));
      return pin === undefined ? Infinity : aroundBoard(boardSpots.get(pin)!, size);
    };
  }, [board, boardSpots, size]);
  // Every part with its place on the canvas. Parts from an example or an older project get theirs here, and keep them
  // once any part changes, as changes start from these.
  const placed = useMemo(() => placeParts(parts, size, rankByPin), [parts, size, rankByPin]);
  const selectedPart = placed.find((part) => part.id === selectedId);
  // What to do next on the canvas, said on it: add a part, or wire one that isn't.
  const unwired = placed.find((part) => !isWired(part));
  const canvasHint = !placed.length
    ? 'Add a part with the buttons above: drag it here, or click it.'
    : unwired
      ? `To wire ${unwired.name}, drag between its pin (the dot) and a pin on the board.`
      : null;
  const warnings = new Set(
    placed
      .filter((part) => chartProblems.parts.has(part.id) || boardPinsUsed(part, board).some((pin) => sharedPins.has(pin)))
      .map((part) => part.id),
  );
  // On the Pico, MicroPython reports an error in the program over the serial port, as a traceback, and runs on at its
  // prompt. Until the next Run or Stop, the error shows at its line in the editor, as a compiler's does, or on its
  // block in a program made from the flowchart, while the flowchart is as it ran.
  const modules = ranChart ? [] : programFiles.map((file) => file.name);
  const pythonError = python && program ? programError(circuit.serial[0]?.text ?? '', modules) : null;
  const pythonErrorKey = pythonError && `${pythonError.file}:${pythonError.line}:${pythonError.message}`;
  // Kept by the error's key, so the editor and the flowchart get a new error when it changes, not with each line printed.
  const shownDiagnostics = useMemo(
    () => (pythonErrorKey && !ranChart ? [pythonError!] : diagnostics),
    [pythonErrorKey, ranChart, diagnostics],
  );
  const errors = shownDiagnostics.filter((d) => d.severity === 'error');
  // What's worth knowing about the program as it's typed: analogWrite on a pin whose timer tone() or a servo takes, a
  // SoftwareSerial port whose RX can't receive, and on the Pico, PWM outputs that can't have their own frequencies.
  const codeWarnings = useMemo(
    () => [
      ...timerClashes(source, programFiles, board),
      ...softwareRxPins(source, programFiles, board),
      ...pwmClashes(source, programFiles, board),
    ],
    [source, programFiles, board],
  );
  // The editor shows the messages about its own file.
  const editorDiagnostics = useMemo(
    () => [...shownDiagnostics, ...codeWarnings].filter((d) => (d.file ?? null) === (shownFile?.name ?? null)),
    [shownDiagnostics, codeWarnings, shownFile?.name],
  );
  const chartError = useMemo(
    () => (pythonErrorKey && ranChart ? { chart: ranChart.chart, problems: placeProgramError(pythonError!, ranChart.lineOwners) } : null),
    [pythonErrorKey, ranChart],
  );
  const placedErrors =
    compileErrors?.chart === flowchart ? compileErrors.problems : chartError?.chart === flowchart ? chartError.problems : null;
  const shownProblems = placedErrors ? mergeProblems(chartProblems, placedErrors) : chartProblems;
  const generated = useMemo(
    () =>
      python
        ? generatePython(flowchart, parts, { pins: board.pins })
        : pic
          ? generatePic(flowchart, parts, { pins: board.pins, chip: pic })
          : generateArduino(flowchart, parts, { pins: board.pins, usbSerial: board.serial === 'usb' }),
    [python, pic, flowchart, parts, board],
  );

  /**
   * Changes the design as one step for Undo; changes made one after another in the same field, or in the same `group`,
   * join one step.
   */
  function changeDesign(update: (design: Design) => Partial<Design>, group: unknown = editingGroup()) {
    setHistory((old) => {
      const fields = update(old.present);
      const same = (Object.keys(fields) as (keyof Design)[]).every((key) => fields[key] === old.present[key]);
      return same ? old : change(old, { ...old.present, ...fields }, group);
    });
  }
  const setFlowchart = (next: Flowchart | ((chart: Flowchart) => Flowchart)) =>
    changeDesign((design) => ({ flowchart: typeof next === 'function' ? next(design.flowchart) : next }));
  const setParts = (next: PartConfig[]) => changeDesign(() => ({ parts: next }));

  /** Goes to an earlier or later design, stopping the program if it was compiled for another board. */
  function travel(to: History<Design>) {
    if (to === history) return;
    if (to.present.board !== boardId) {
      stop();
      setDiagnostics([]);
    }
    setHistory(to);
  }
  const undoChange = () => travel(undo(history));
  const redoChange = () => travel(redo(history));

  // Ctrl+Z (⌘Z) undoes, and Ctrl+Y or Ctrl+Shift+Z (⇧⌘Z) redoes, except where typing has an undo of its own.
  const latestTravel = useRef({ undoChange, redoChange });
  useEffect(() => {
    latestTravel.current = { undoChange, redoChange };
  });
  useEffect(() => {
    const stopWatching = watchEditing();
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const redoing = (key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey);
      if (key !== 'z' && !redoing) return;
      // The code editor, the serial monitor's text box and the share link have their own.
      if ((event.target as Element).closest?.('.cm-editor, .serial, .project-message')) return;
      event.preventDefault();
      if (redoing) latestTravel.current.redoChange();
      else latestTravel.current.undoChange();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      stopWatching();
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // The browser keeps the project as it changes, so it's there again after a reload.
  useEffect(() => {
    keepProject({
      project: { board: boardId, view, flowchart, parts, code: sources, files },
      name: projectName,
      example: opened?.example.id ?? null,
      edited,
    });
  }, [boardId, view, flowchart, parts, sources, files, projectName, opened, edited]);

  // The EEPROMs change as a program runs, so the browser keeps them when it stops and when the page goes away (a reload,
  // or a tab hidden, which may then be closed without a pagehide on a phone).
  useEffect(() => {
    if (!program) keepEeproms(eeproms.current);
  }, [program]);
  useEffect(() => {
    const keep = () => keepEeproms(eeproms.current);
    const hidden = () => document.visibilityState === 'hidden' && keep();
    window.addEventListener('pagehide', keep);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', keep);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);

  /** Compiles and runs what's in the open tab: the sketch, or the code made from the flowchart. */
  async function run() {
    unlockSound();
    setRanView(view);
    setProgram(null);
    setProblem(null);
    setCompileErrors(null);
    setRanChart(null);
    if (view === 'flowchart' && problemCount(chartProblems) > 0) {
      const count = problemCount(chartProblems);
      setStatus('failed');
      setProblem(`Fix the ${count === 1 ? 'problem' : `${count} problems`} marked in red first.`);
      return;
    }
    // On a narrow screen the board shows as the program starts, to see what it does.
    if (matchMedia(NARROW).matches) setPane('board');
    if (boardId === 'pico') return runPython();
    setStatus('compiling');
    const debug = view === 'flowchart' ? debugCode() : null;
    try {
      // The Code tab's program is compiled, with the user's own files, for the debugger to step through by line and
      // watch its variables.
      const options = debug ? { symbols: true } : { lines: true, symbols: true, files: programFiles };
      const result = await compileSketch(debug?.code ?? source, boardId, options);
      // The Code tab's editor marks errors at their lines; in code made from a flowchart they go on blocks instead.
      setDiagnostics(debug ? [] : result.diagnostics);
      if (result.ok) {
        const software = debug ? [] : softwarePorts(source, programFiles, board);
        setRanSoftware(software);
        const variables = flowchart.variables.map((v) => ({ name: v.name, type: v.type, location: result.symbols?.[v.name] }));
        setProgram({
          board: boardId,
          hex: result.hex,
          debug: debug ? { blockIds: debug.blockIds, variables } : undefined,
          tooBigToDebug: result.tooBigToDebug,
          softwareSerial: software,
          code:
            !debug && result.lines
              ? {
                  source,
                  files: programFiles,
                  lines: result.lines,
                  globals: programGlobals(source, programFiles, result.symbols),
                  functions: result.functions,
                }
              : undefined,
        });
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

  /**
   * Runs the Code tab's program on the Pico, or the code made from the flowchart, which MicroPython runs as it is:
   * nothing to compile, only the file system to write it to, once the Pico's firmware has loaded. The Code tab's
   * program reports its lines as it runs, for the debugger (src/sim/pico/debugPort.ts).
   */
  async function runPython() {
    setDiagnostics([]);
    setStatus('compiling');
    try {
      const littlefs = await loadPico();
      const fromChart = view === 'flowchart' ? debugCode() : null;
      // The program says where it keeps its variables' values as it starts (Board.variablesAt).
      const variables = flowchart.variables.map((v, index) => ({ ...v, location: fromChart?.variableLocations?.[index] }));
      setProgram({
        board: boardId,
        hex: pythonProgramHex(littlefs, fromChart?.code ?? source, fromChart ? [] : programFiles, !fromChart),
        debug: fromChart ? { blockIds: fromChart.blockIds, variables } : undefined,
        code: fromChart ? undefined : { source, files: programFiles, ...pythonDebugInfo(source, programFiles) },
      });
      setRanChart(fromChart && { chart: flowchart, lineOwners: fromChart.lineOwners });
      setStatus('running');
    } catch (error) {
      setStatus('failed');
      setProblem((error as Error).message);
    }
  }

  function stop() {
    setProgram(null);
    setRanChart(null);
    setStatus('idle');
  }

  function changeBoard(id: BoardId) {
    // The running program was compiled for the old board.
    stop();
    setRanSoftware([]);
    const to = BOARDS[id];
    // An example that hasn't been changed opens again for the new board, in its version for it if it has one.
    const same = opened && !edited ? examplesFor(id).find((e) => e.id === opened.example.id) : undefined;
    if (same) {
      const loaded = loadExample(same, to);
      changeDesign(() => ({ board: id, ...loaded }));
    } else {
      // Parts and Set pin blocks keep their Arduino pin number where the new board has it: 2 on an Uno is PB2 on an
      // ATtiny85. Parts with no such pin (moving to or from a PIC) spread over free pins, away from the serial port's.
      const taken = new Set(serialPinsKeptFree(to));
      // Parts that would be on a bigger board move off it.
      changeDesign((design) => ({
        board: id,
        // Bends were made for the other board's pins.
        parts: clearOfBoard(
          design.parts.map((part) => withoutBends(fitPartToBoard(part, to.pins, board.pins, taken))),
          boardSize(to),
        ),
        flowchart: changePins(design.flowchart, (pin) => samePin(pin, board.pins, to.pins) ?? pin),
        opened: null,
      }));
    }
    if (same || to.language !== 'arduino' || !arduino) {
      // The editor shows the new board's program.
      setEditorKey((key) => key + 1);
      setDiagnostics([]);
    }
  }

  /** `example` on `to`, as the design; the Code tab gets its program, and the project its name. */
  function loadExample(example: Example, to: BoardModel): Omit<Design, 'board'> {
    const loaded = exampleOn(example, to);
    setSources((old) => ({ ...old, [codeKey(to)]: loaded.code }));
    // The example's program doesn't use them, and they'd be compiled with it.
    setFiles((old) => ({ ...old, [codeKey(to)]: [] }));
    setOpenFile(null);
    setBreakpoints(new Set());
    setCompileErrors(null);
    setSelectedId(null);
    setProjectName(example.name);
    return { opened: { example, ...loaded }, flowchart: loaded.flowchart, parts: loaded.parts };
  }

  /** Opening an example, a project or a new one starts Undo afresh, as it replaces the Code tab's programs too. */
  function openExample(id: string) {
    const next = examples.find((e) => e.id === id);
    if (!next) return;
    if (edited && !confirm('Replace your program, flowchart and parts with this example?')) return;
    stop();
    eeproms.current.clear();
    keepEeproms(eeproms.current);
    setHistory(startHistory({ board: boardId, ...loadExample(next, board) }));
    setView(next.flowchart ? 'flowchart' : 'code');
    setDiagnostics([]);
    setEditorKey((key) => key + 1);
  }

  /**
   * Replaces everything with a project from a file or a shared link, with each board's EEPROM as its programs left it.
   * A link asks first if it would replace changes the browser keeps, and returns whether it opened.
   */
  function openProject(next: Project, name: string, shared = false): boolean {
    const replace = 'Open the shared project? It takes the place of yours in this browser. To keep yours, Cancel and Save it first.';
    if (shared && edited && !confirm(replace)) return false;
    stop();
    eeproms.current.clear();
    for (const [board, bytes] of next.eeproms ?? []) eeproms.current.set(board, Uint8Array.from(bytes));
    keepEeproms(eeproms.current);
    setHistory(startHistory({ board: next.board, flowchart: next.flowchart, parts: next.parts, opened: null }));
    setView(next.view);
    setSources(next.code);
    setFiles(next.files);
    setOpenFile(null);
    setBreakpoints(new Set());
    setSelectedId(null);
    setDiagnostics([]);
    setCompileErrors(null);
    setProjectName(name);
    setEditorKey((key) => key + 1);
    return true;
  }

  /** An empty flowchart, no parts and the starting programs, on the same board. */
  function newProject() {
    if (edited && !confirm('Start a new project? It replaces your program, flowchart and parts.')) return;
    openProject({ board: boardId, view: 'flowchart', flowchart: EMPTY_FLOWCHART, parts: [], code: {}, files: {} }, 'project');
  }

  /**
   * Puts the code made from the flowchart in the Code tab as this board's program, to go on editing by hand, and opens
   * it there. It asks first if that would replace a program of the user's own. The flowchart and the user's own files
   * stay as they are.
   */
  function editAsCode() {
    const taken = takeChartCode({ sources, key: sourceKey, starter, example: opened?.code }, generated.code);
    const replace = 'Replace your program in the Code tab with the code made from this flowchart?';
    if (taken.replaces && !confirm(replace)) return;
    setSources(taken.sources);
    setOpenFile(null);
    setDiagnostics([]);
    // Breakpoints set on the old program's lines aren't at the same places in this one.
    setLineBreakpoints((old) => ({ ...old, [`${editorKey}:${sourceKey}`]: NO_LINES }));
    setView('code');
  }

  /** Adds a file of the user's own beside the program, with what it needs to start (newFileText), and opens it. */
  function addFile(name: string) {
    const others = programFiles.map((file) => file.name);
    setProgramFiles((old) => [...old, { name, text: newFileText(name, board.language, boardId, others) }]);
    setOpenFile(name);
  }

  function renameFile(from: string, to: string) {
    setProgramFiles((old) => old.map((file) => (file.name === from ? { ...file, name: to } : file)));
    if (openFile === from) setOpenFile(to);
  }

  function deleteFile(name: string) {
    setProgramFiles((old) => old.filter((file) => file.name !== name));
    if (openFile === name) setOpenFile(null);
  }

  /** The variant a new part of `kind` starts as, if not its first: on a chip without I2C, an LCD is wired to pins. */
  const newVariant = (kind: PartKind) => (kind === 'lcd' && !board.i2c ? PIN_WIRING : undefined);

  /** Why a part of `kind` can't go on the board, or null if it can. */
  function cantAdd(kind: PartKind): string | null {
    if (fitsOnBoard(kind, board.pins, newVariant(kind))) return null;
    if (kind === 'lcd') return `${board.name} has no I2C, and too few pins to wire an LCD to`;
    return `${board.name} doesn’t have the pins a ${PART_TYPES[kind].name.toLowerCase()} needs`;
  }

  /** Adds a part of `kind`, not wired yet, at `at` on the canvas or else where there's room, and selects it. */
  function addPart(kind: PartKind, at?: Point) {
    const names = new Set(parts.map((part) => part.name));
    const spot = at && dropSpot(kind, at, placed.map(partFrame), size);
    const part = { ...newPart(kind, board.pins, new Set(), names, newVariant(kind)), pins: {}, ...(spot && { at: spot }) };
    setParts(placeParts([...placed, part], size, rankByPin));
    setSelectedId(part.id);
  }

  /** What wiring `part`'s pin `pinId` to the board's pin `to` would mean: why it can't, or what's worth knowing. */
  function checkPin(part: PartConfig, pinId: string, to: PinName) {
    const partPin = partPins(part).find((pin) => pin.id === pinId)!;
    const pin = board.pins.find((p) => p.name === to)!;
    const problem = pinMisfit(partPin, pin, part.variant);
    const others = placed.filter((other) => other.id !== part.id && boardPinsUsed(other, board).includes(to));
    const [tx, rx] = serialPins(board);
    const serial = to === tx ? 'TX' : to === rx ? 'RX' : undefined;
    // Serial1 and on, which only typed code uses.
    const more = serialPorts(board)
      .slice(1)
      .find(({ pins }) => pins !== 'usb' && (pins.tx === to || pins.rx === to));
    const morePin = more && more.pins !== 'usb' && (to === more.pins.tx ? 'TX' : 'RX');
    const spi = board.spi && (['mosi', 'miso', 'sck'] as const).find((name) => board.spi![name] === to);
    const notes = [
      partPin.note?.(pin),
      others.length ? `also used by ${others.map((other) => other.name).join(', ')}` : undefined,
      serial && `the serial port’s ${serial}: Print and typed can’t share it`,
      more && `${more.name}’s ${morePin}: a sketch that uses ${more.name} can’t share it`,
      spi && `SPI’s ${spi.toUpperCase()}: SPI.transfer ${SPI_USE[spi]}`,
    ];
    return { problem, note: notes.filter(Boolean).join(' · ') || null };
  }

  /** Wires a part's pin to the board's pin `to`, or unplugs it (null). */
  function wirePart(id: string, pinId: string, to: PinName | null) {
    const part = placed.find((p) => p.id === id)!;
    const pins = { ...part.pins };
    if (to) pins[pinId] = to;
    else delete pins[pinId];
    changePart({ ...part, pins });
  }

  /** Gives a part pin's wire bends and a colour, or takes them away (null). */
  function shapeWire(id: string, pinId: string, look: WireLook | null) {
    const part = placed.find((p) => p.id === id)!;
    const wires = { ...part.wires };
    if (look) wires[pinId] = look;
    else delete wires[pinId];
    const { wires: _, ...rest } = part;
    setParts(placed.map((p) => (p.id === id ? (Object.keys(wires).length ? { ...rest, wires } : rest) : p)));
  }

  /**
   * Saves a part's changed settings. A pin that doesn't fit its new variant (a button wired differently) moves to a
   * free one, and a wire whose pin moves loses its bends (see keepWireLooks).
   */
  function changePart(changed: PartConfig) {
    const others = parts.filter((part) => part.id !== changed.id);
    const taken = new Set([...serialPinsKeptFree(board), ...countPinUsers(others, board).keys()]);
    const fit = (part: PartConfig) => keepWireLooks(fitPartToBoard(changed, board.pins, [], taken), part);
    setParts(placed.map((part) => (part.id === changed.id ? fit(part) : part)));
  }

  /**
   * Moves a part on the canvas, and its wires' bends with it, to `at`, or else where it's clear of the others (see
   * dropSpot): with an arrow key, on the `way` it went.
   */
  function movePart(id: string, at: Point, group?: object, way?: Point) {
    const move = (design: Design) => {
      const parts = placeParts(design.parts, size, rankByPin);
      const others = parts.filter((part) => part.id !== id).map(partFrame);
      const around = { boardPins: boardSpots, keepOff: [{ x: 0, y: 0, ...size }, ...others] };
      const spot = (part: PartConfig) => dropSpot(part.kind, at, others, size, way);
      return parts.map((part) => (part.id === id ? movedTo(part, spot(part), around) : part));
    };
    changeDesign((design) => ({ parts: move(design) }), group);
  }

  const removePart = (id: string) => setParts(placed.filter((part) => part.id !== id));

  // A part just selected shows its settings under the canvas: once the press that selected it is over, so a wire
  // being dragged from its pin doesn't move, they scroll into view if they're out of it.
  const pointerDown = useRef(false);
  useEffect(() => {
    if (!selectedId) return;
    const show = () => document.querySelector('.bench .part-settings')?.scrollIntoView({ block: 'nearest' });
    if (!pointerDown.current) {
      show();
      return;
    }
    window.addEventListener('pointerup', show, { once: true });
    return () => window.removeEventListener('pointerup', show);
  }, [selectedId]);
  useEffect(() => {
    const down = () => (pointerDown.current = true);
    const up = () => (pointerDown.current = false);
    window.addEventListener('pointerdown', down, { capture: true });
    window.addEventListener('pointerup', up, { capture: true });
    window.addEventListener('pointercancel', up, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', down, { capture: true });
      window.removeEventListener('pointerup', up, { capture: true });
      window.removeEventListener('pointercancel', up, { capture: true });
    };
  }, []);

  // What the Code tab says over its editor: about the file open, or what's worth knowing to step through the program.
  const tabNote = [
    shownFile
      ? fileNote(shownFile.name, mainFile)
      : program?.code && !codeRunning
        ? 'The code has changed since it ran. Run it again to step through it.'
        : program?.tooBigToDebug
          ? `Compiled for the debugger, this ${arduino ? 'sketch' : 'C program'} doesn’t fit the ${board.name}, so ` +
            'it runs without pausing or stepping.'
          : '',
    !shownFile && !program?.tooBigToDebug && 'Click left of a line’s number, or press F9, to pause there.',
  ]
    .filter(Boolean)
    .join(' ');

  // Why the program couldn't run, or stopped, in a line next to Run (the whole of it shows under the program).
  const problemsShown =
    (status === 'failed' && ranView === view) || (python && (errors.length > 0 || chartError !== null));
  const { blocks: blockProblems, variables: variableProblems, parts: partProblems } = shownProblems;
  const chartProblemList = [...blockProblems.values(), ...variableProblems.values(), ...partProblems.values()];
  const firstError = errors[0];
  const failure = !problemsShown
    ? null
    : view === 'flowchart' && chartProblemList.length
      ? andMore(chartProblemList[0], chartProblemList.length)
      : view === 'code' && firstError
        ? andMore(`${firstError.file ? `${firstError.file}, line` : 'Line'} ${firstError.line}: ${firstError.message}`,
            errors.length)
        : chartError
          ? `MicroPython stopped the flowchart’s program at line ${pythonError!.line}: ${pythonError!.message}`
          : problem && firstLine(problem);

  /** Shows what `failure` is about: the block, variable or part with the problem, the line with the error, or else
   * the compiler's whole message. */
  function showFailure() {
    const narrow = matchMedia(NARROW).matches;
    if (view === 'flowchart' && !blockProblems.size && !variableProblems.size && partProblems.size) {
      setSelectedId([...partProblems.keys()][0]);
      if (narrow) setPane('board');
      return;
    }
    if (narrow) setPane('program');
    const error = view === 'code' ? firstError : undefined;
    if (error && (error.file ?? null) !== (shownFile?.name ?? null)) {
      setOpenFile(error.file ?? null);
      return;
    }
    if (error) {
      editor.current?.showLine(error.line);
      return;
    }
    // After the program's pane shows, on a narrow screen.
    requestAnimationFrame(() => {
      const marked = document.querySelector('.code .fc-problem');
      const target = marked?.closest('.fc-block-wrap, .fc-variable') ?? marked;
      (target ?? document.querySelector('.code .problems'))?.scrollIntoView({ block: 'center' });
    });
  }

  return (
    <main className="app">
      <header className="topbar">
        <h1
          title={
            arduino
              ? 'Build a flowchart or write an Arduino sketch, connect parts, then click Run.'
              : python
                ? 'Build a flowchart or write a MicroPython program, connect parts, then click Run.'
                : 'Build a flowchart or write a C program for the chip, connect parts, then click Run.'
          }
        >
          Enki
        </h1>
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
              [arduino ? 'Arduino sketches' : python ? 'MicroPython programs' : 'C programs', examples.filter((e) => !e.flowchart)] as const,
            ]
              .filter(([, group]) => group.length)
              .map(([label, group]) => (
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
          project={() => ({ board: boardId, view, flowchart, parts, code: sources, files, eeproms: eeproms.current })}
          name={projectName}
          onNew={newProject}
          onOpen={openProject}
        />
        <span className="project-buttons">
          <button onClick={undoChange} disabled={!history.past.length} title={`Undo the last change to the flowchart, parts or board (${MAC ? '⌘Z' : 'Ctrl+Z'})`}>
            Undo
          </button>
          <button onClick={redoChange} disabled={!history.future.length} title={`Redo what Undo took back (${MAC ? '⇧⌘Z' : 'Ctrl+Y'})`}>
            Redo
          </button>
        </span>
      </header>

      {/* Stays in sight: at the top of the window, over the program and the board, or on a narrow screen as the page
          scrolls, with the switch between them. */}
      <div className="runbar">
        <div className="pane-switch" role="tablist" aria-label="Show">
          {(['program', 'board'] as const).map((name) => (
            <button key={name} role="tab" aria-selected={pane === name} onClick={() => setPane(name)}>
              {name === 'program' ? 'Program' : 'Board'}
            </button>
          ))}
        </div>
        {status === 'running' ? (
          <button className="primary" onClick={stop}>
            Stop
          </button>
        ) : (
          <button
            className="primary"
            onClick={run}
            disabled={status === 'compiling'}
            title={`Run the ${view === 'flowchart' ? 'flowchart' : 'Code tab’s program'} on the board`}
          >
            {status === 'compiling'
              ? python
                ? 'Starting…'
                : 'Compiling…'
              : view === 'flowchart'
                ? 'Run flowchart'
                : 'Run code'}
          </button>
        )}
        {status === 'running' && circuit.debug && (
          <span className="debug-controls">
            {paused ? <button onClick={circuit.resume}>Continue</button> : <button onClick={circuit.pause}>Pause</button>}
            {program?.code ? (
              <>
                <button
                  onClick={circuit.stepOver}
                  title="Run the highlighted line, and any function of the program’s it calls, then pause before the next line"
                >
                  Step over
                </button>
                <button
                  onClick={circuit.step}
                  title="Run the highlighted line, then pause before the next one, inside a function of the program’s it calls"
                >
                  Step into
                </button>
                <button
                  onClick={circuit.stepOut}
                  disabled={!circuit.debug.canStepOut}
                  title={
                    circuit.debug.canStepOut
                      ? 'Run to the end of this function, then pause where it was called from'
                      : 'Step out returns from a function the program’s own code called, such as one setup() calls'
                  }
                >
                  Step out
                </button>
              </>
            ) : (
              <button onClick={circuit.step} title="Run the highlighted block, then pause before the next one">
                Step
              </button>
            )}
          </span>
        )}
        <span className="status">
          {status === 'running'
            ? `${paused ? `Paused${pausedLine ? ` at line ${pausedLine}` : ''} · ` : ''}Chip time: ${circuit.simSeconds.toFixed(2)} s`
            : status === 'compiling' && python
              ? 'Starting MicroPython…'
              : STATUS_TEXT[status === 'failed' && ranView !== view ? 'idle' : status]}
        </span>
        <label className="sound">
          <input type="checkbox" checked={soundOn} onChange={(event) => setSoundOn(event.target.checked)} /> Sound
        </label>
        {failure && (
          <p className="run-problem" role="alert">
            <span>{failure}</span>
            <button onClick={showFailure}>Show me</button>
          </p>
        )}
      </div>

      <div className={`workspace show-${pane}`}>
        {/* The editor gets shorter while the watch shows under it, so both fit on the screen. */}
        <section className={view === 'code' && codeRunning && circuit.debug?.watch ? 'code watching' : 'code'}>
          <div className="tabs" role="tablist" aria-label="Program">
            {(['code', 'flowchart'] as const).map((tab) => (
              <button key={tab} role="tab" aria-selected={view === tab} onClick={() => setView(tab)}>
                {tab === 'code' ? 'Code' : 'Flowchart'}
              </button>
            ))}
          </div>
          {view === 'code' && (
            <FileTabs
              main={mainFile}
              files={programFiles.map((file) => file.name)}
              open={shownFile?.name ?? null}
              withErrors={new Set(errors.map((d) => d.file ?? null))}
              onOpen={setOpenFile}
              nameProblem={(name, others) => fileNameProblem(name, board.language, others)}
              onAdd={addFile}
              onRename={renameFile}
              onDelete={deleteFile}
              actions={
                arduino && (
                  <button aria-expanded={librariesOpen} onClick={() => setLibrariesOpen((open) => !open)}>
                    Libraries
                  </button>
                )
              }
            />
          )}
          {view === 'code' && arduino && librariesOpen && (
            <LibraryList
              libraries={librariesFor(boardId as CompiledBoardId)}
              board={board.name}
              file={shownFile?.name ?? mainFile}
              text={shownFile?.text ?? source}
              onInclude={(library) => editor.current?.addIncludes(library.includes.map((header) => `#include <${header}>`))}
              onClose={() => setLibrariesOpen(false)}
            />
          )}
          {/* Run's label says which program it runs, so only the Code tab has a note: what helps to debug it. */}
          {view === 'code' && tabNote && <p className="tab-note">{tabNote}</p>}
          {view === 'flowchart' ? (
            <FlowchartEditor
              chart={flowchart}
              onChange={setFlowchart}
              pins={board.pins}
              parts={parts}
              serial={board.serial !== null}
              problems={shownProblems}
              code={generated.code}
              codeLanguage={arduino ? 'Arduino' : python ? 'MicroPython' : 'C'}
              onEditCode={editAsCode}
              running={
                program?.debug && circuit.debug
                  ? {
                      block: circuit.debug.current,
                      paused,
                      variables: circuit.debug.variables,
                      inputs: circuit.debug.inputs,
                    }
                  : null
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
            // Reopens with the current sketch after the Flowchart tab, and with another board's program; editorKey
            // changes when an example loads.
            <CodeEditor
              key={editorId}
              handle={editor}
              initialValue={shownFile?.text ?? source}
              onChange={
                shownFile
                  ? (text) => setProgramFiles((old) => old.map((file) => (file.name === shownFile.name ? { ...file, text } : file)))
                  : setSource
              }
              diagnostics={editorDiagnostics}
              initialBreakpoints={editorBreakpoints}
              onBreakpoints={(lines) => setLineBreakpoints((old) => ({ ...old, [editorId]: lines }))}
              running={
                codeRunning && circuit.debug && circuit.debug.file === (shownFile?.name ?? null)
                  ? { line: circuit.debug.line, paused }
                  : null
              }
              language={python ? 'python' : 'cpp'}
            />
          )}
          {view === 'code' && codeRunning && circuit.debug?.watch && (
            <WatchPanel
              watch={circuit.debug.watch}
              paused={paused}
              hasLocals={program?.code?.functions !== undefined}
              note={python ? 'MicroPython keeps no names for local variables, so only main.py’s globals show.' : undefined}
            />
          )}
          {problemsShown && (
            <div className="problems" role="alert">
              {view === 'code' && errors.map((d) => (
                <p key={`${d.file}:${d.line}:${d.column}:${d.message}`}>
                  <strong>{d.file || programFiles.length ? `${d.file ?? mainFile}, line ${d.line}` : `Line ${d.line}`}:</strong>{' '}
                  {d.message}
                </p>
              ))}
              {chartError && (
                <p>
                  {chartError.problems && view === 'flowchart'
                    ? 'MicroPython stopped at a problem in the flowchart. It’s marked in red.'
                    : `MicroPython stopped the flowchart’s program at line ${pythonError!.line}: ${pythonError!.message}`}
                </p>
              )}
              {problem && <pre>{problem}</pre>}
            </div>
          )}
        </section>

        <section className="bench">
          <Canvas
            board={<BoardView board={boardId} led={circuit.led} powered={program !== null} levels={circuit.levels} />}
            boardSize={size}
            boardSpots={boardSpots}
            i2c={board.i2c}
            parts={placed}
            selected={selectedPart?.id ?? null}
            onSelect={setSelectedId}
            onMove={movePart}
            onRemove={removePart}
            onAdd={addPart}
            cantAdd={cantAdd}
            checkPin={checkPin}
            onWire={wirePart}
            onShape={shapeWire}
            picture={(part) => (
              <PartVisual
                part={part}
                output={circuit.outputs.get(part.id)}
                soundOn={audible}
                onInput={(value) => circuit.setInput(part.id, value)}
                onTurn={(value) => {
                  changePart({ ...part, value });
                  circuit.setInput(part.id, value);
                }}
              />
            )}
            reading={(part) => partReading(part, circuit.outputs.get(part.id))}
            pins={(part) => pinText(part, board)}
            warnings={warnings}
            hint={canvasHint}
            // Changes as an example or project opens.
            fitKey={editorKey}
          />

          {selectedPart ? (
            <PartSettings
              key={selectedPart.id}
              part={selectedPart}
              board={board}
              output={circuit.outputs.get(selectedPart.id)}
              sharedPins={sharedPins}
              nameProblem={chartProblems.parts.get(selectedPart.id)}
              onChange={changePart}
              onRename={(from, to) => setFlowchart((chart) => renameVariable(chart, from, to))}
              onInput={(value) => circuit.setInput(selectedPart.id, value)}
              onRemove={() => removePart(selectedPart.id)}
            />
          ) : (
            placed.length > 0 && (
              <p className="bench-hint">
                Drag a wire to bend it, and click it to colour, straighten or unplug it. Click a part to change its
                name, pins and settings; drag the background to look around.
              </p>
            )
          )}

          {board.serial && (
            <SerialMonitor
              text={circuit.serial[shownPort]?.text ?? ''}
              ports={ports}
              sent={circuit.serial.map((output) => output.bytes)}
              port={shownPort}
              onPort={setSerialPort}
              running={status === 'running'}
              lineEnding={lineEnding}
              onLineEnding={setLineEnding}
              baud={monitorBauds.get(shownPort) ?? MONITOR_BAUD}
              onBaud={(baud) => setMonitorBauds((bauds) => new Map(bauds).set(shownPort, baud))}
              programBaud={circuit.serial[shownPort]?.baud ?? null}
              onSend={(text) => circuit.sendSerial(text, shownPort)}
              sendHint={python ? 'A line for input(), or Python at the >>> prompt' : undefined}
              onClear={() => circuit.clearSerial(shownPort)}
            />
          )}
          {circuit.keyboard && <KeyboardBox {...circuit.keyboard} onClear={circuit.clearKeyboard} />}
          {circuit.mouse && <MouseBox {...circuit.mouse} />}
        </section>
      </div>
    </main>
  );
}

const NO_LINES: readonly number[] = [];
const NO_FILES: ProgramFile[] = [];

/** Where the program and the board take turns on the screen, with a switch between them (styles.css says the same). */
const NARROW = '(max-width: 999px)';

/** The first of `count` problems, saying how many more there are. */
function andMore(first: string, count: number): string {
  return count > 1 ? `${first} (and ${count - 1} more)` : first;
}

/** A message's first line, shortened to fit beside Run. */
function firstLine(text: string): string {
  const line = text.trim().split('\n')[0];
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

/** What the Code tab says over a file of the user's own beside the program `main`: how the program uses it. */
function fileNote(name: string, main: string): string {
  if (name.endsWith('.py')) return `Use it in ${main} with import ${name.slice(0, -'.py'.length)}.`;
  if (name.endsWith('.h')) return `Include it with #include "${name}" in the files that use it.`;
  return `It’s compiled with ${main}. Declare its functions in a header ${main} includes, to call them there.`;
}

/**
 * The global variables of a C or C++ program, as the compiler placed them (`symbols`): the program's own file's, then
 * those of the user's others that it hasn't got already, as a header's `extern` declaration and its definition.
 */
function programGlobals(source: string, files: readonly ProgramFile[], symbols?: Record<string, VariableLocation>) {
  const all = [source, ...files.map((file) => file.text)].flatMap((text) => globalVariables(text, symbols));
  return all.filter((variable, i) => all.findIndex((other) => other.name === variable.name) === i);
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
    for (const pin of new Set(boardPinsUsed(part, board))) users.set(pin, (users.get(pin) ?? 0) + 1);
  }
  return users;
}

/**
 * The board pins a part uses, after its name on the canvas: "pin 13", "TRIG 12 · ECHO 11", "I2C", or "not wired" if
 * any of its pins isn't; none for more than 2 pins.
 */
function pinText(part: PartConfig, board: BoardModel): string {
  if (usesI2c(part)) return board.i2c ? 'I2C' : '';
  const pins = partPins(part);
  if (pins.some((pin) => part.pins[pin.id] === undefined)) return 'not wired';
  if (pins.length === 1) return `pin ${part.pins[pins[0].id]}`;
  return pins.length === 2 ? pins.map((pin) => `${pin.label} ${part.pins[pin.id]}`).join(' · ') : '';
}
