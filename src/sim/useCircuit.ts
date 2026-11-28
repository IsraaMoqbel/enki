import { useEffect, useRef, useState } from 'react';
import type { BoardId } from '../../shared/compileApi';
import type { ProgramFile } from '../../shared/programFiles';
import { wiringKey } from '../parts/partTypes';
import type { PartConfig, PartOutput } from '../parts/types';
import type { Board, PinLevel } from './board';
import { BOARDS, serialPorts, type SoftwarePort } from './boards';
import { Circuit } from './circuit';
import { CodeDebugger, type CodeDebugInfo, type CodeWatch } from './codeDebugger';
import { FlowchartDebugger, type DebugInfo, type DebugMode, type VariableValue } from './flowchartDebugger';
import type { Click } from './hid';
import { erasedEeprom } from './eeprom';
import { MONITOR_BAUD } from './uart';

// After the tab was hidden, catch up at most this much chip time in one frame so the page doesn't freeze.
const MAX_FRAME_SECONDS = 0.05;
// While a step runs, the chip runs as fast as the browser can for this long each frame, in slices of chip time, so
// stepping over a delay(1000) takes a moment rather than a second, and millis() still counts all of it.
const STEP_FRAME_MS = 12;
const STEP_SLICE_SECONDS = 0.001;
// The serial monitor keeps this many characters of the newest output.
const SERIAL_KEEP = 20_000;

export interface Program {
  board: BoardId;
  hex: string;
  /** For programs made from a flowchart in debug mode. */
  debug?: DebugInfo;
  /** For typed code compiled for the debugger: the code and the user's files, where its lines are, and its variables. */
  code?: CodeDebugInfo & { source: string; files: readonly ProgramFile[] };
  /** Typed code that only fits the chip compiled as usual, so it runs without the debugger. */
  tooBigToDebug?: boolean;
  /** The SoftwareSerial ports typed code declares (softwarePorts), which the serial monitor reaches as well as Serial. */
  softwareSerial?: readonly SoftwarePort[];
}

export interface DebugState {
  mode: DebugMode;
  /** The block running now, or about to run when paused, in a program made from a flowchart. */
  current: string | null;
  /** The line running now, or about to run when paused, in typed code. */
  line: number | null;
  /** The file of the user's own that `line` is in, or null for the program's own. */
  file: string | null;
  /** Whether typed code is in a function its own code called, which Step out can return from. */
  canStepOut: boolean;
  /** Typed code's variables. */
  watch: CodeWatch | null;
  variables: Record<string, VariableValue>;
  /** The last input each part was given, by part id, for the readings in the watch (see Circuit.inputs). */
  inputs: Record<string, number>;
}

interface Frame {
  simSeconds: number;
  /** Whether the board's own LED is on (BoardModel.led). */
  led: boolean;
  /** What each part shows, by part id (see ConnectedPart.read). */
  outputs: ReadonlyMap<string, PartOutput>;
  /** Each digital pin's level, by pin name. */
  levels: Readonly<Record<string, PinLevel>>;
  /** Present while a program made from a flowchart, or typed code compiled for the debugger, runs. */
  debug: DebugState | null;
}

const STOPPED: Frame = { simSeconds: 0, led: false, outputs: new Map(), levels: {}, debug: null };

/**
 * What the program has sent from a serial port: the newest of it, and how many bytes in all; and the rate its USART is
 * set to while it's on (Board.serialBaud), else null.
 */
export interface SerialOutput {
  text: string;
  bytes: number;
  baud: number | null;
}

/** What the board has typed as a USB keyboard (see HidKeyboard). */
export interface KeyboardView {
  text: string;
  lastKey: string;
}

/** Where the board has put the pointer as a USB mouse (see HidMouse). */
export interface MouseView {
  x: number;
  y: number;
  buttons: number;
  wheel: number;
  clicks: readonly Click[];
}

/**
 * Runs `program` in real time with `parts` connected, from reset each time a new program object is passed. Null stops it.
 * Adding, removing or moving parts rewires them without restarting the program. Programs with debug info can be
 * paused, stepped block by block or line by line (a step runs at the browser's full speed), and stopped at
 * `breakpoints` (block ids), or at `lineBreakpoints` in the program's own file and `fileBreakpoints` in the user's
 * others. What the program sends from each serial port collects in `serial`, by the port's number (serialPorts), which stays after
 * it stops and empties when the next program starts. Likewise `keyboard` and `mouse`: what a board that's a USB keyboard or mouse has typed, and where it
 * put the pointer, or null if it isn't one. A board with a data EEPROM gets its own from `eeproms`, by board, which
 * programs write to and the next program on the board starts with; one the map hasn't got starts erased.
 */
export function useCircuit(
  program: Program | null,
  parts: readonly PartConfig[],
  breakpoints: ReadonlySet<string>,
  lineBreakpoints: ReadonlySet<number>,
  fileBreakpoints: ReadonlyMap<string, ReadonlySet<number>>,
  eeproms: Map<BoardId, Uint8Array>,
  monitorBauds: ReadonlyMap<number, number>,
) {
  const [frame, setFrame] = useState<Frame>(STOPPED);
  const [serial, setSerial] = useState<readonly SerialOutput[]>([]);
  const [keyboard, setKeyboard] = useState<KeyboardView | null>(null);
  const [mouse, setMouse] = useState<MouseView | null>(null);
  const serialOutput = useRef<SerialOutput[]>([]);
  // Whether serialOutput has changed since the last frame.
  const serialChanged = useRef(false);
  const circuit = useRef<Circuit | null>(null);
  const debuggerRef = useRef<FlowchartDebugger | CodeDebugger | null>(null);
  const latest = useRef({ parts, breakpoints, lineBreakpoints, fileBreakpoints, monitorBauds });

  useEffect(() => {
    latest.current = { parts, breakpoints, lineBreakpoints, fileBreakpoints, monitorBauds };
    if (debuggerRef.current) setBreakpoints(debuggerRef.current, latest.current);
  });

  useEffect(() => {
    if (circuit.current) setMonitorBauds(circuit.current.board, monitorBauds);
  }, [monitorBauds]);

  useEffect(() => {
    if (!program) return;
    const model = BOARDS[program.board];
    let eeprom = eeproms.get(program.board);
    if (!eeprom && model.eepromBytes) eeproms.set(program.board, (eeprom = erasedEeprom(model.eepromBytes)));
    // Floating pins read differently each run, as on a real chip.
    const running = new Circuit(model.create(program.hex, Math.random, eeprom), latest.current.parts);
    setMonitorBauds(running.board, latest.current.monitorBauds);
    const debug = program.debug
      ? new FlowchartDebugger(running.board, program.debug)
      : program.code
        ? new CodeDebugger(running.board, program.code)
        : null;
    if (debug) setBreakpoints(debug, latest.current);
    circuit.current = running;
    debuggerRef.current = debug;

    const ports = serialPorts(BOARDS[program.board], program.softwareSerial);
    for (const { number, pins, software } of ports) {
      if (software && pins !== 'usb') running.board.addSoftwareSerial?.(number, pins);
    }
    serialOutput.current = ports.map(() => ({ text: '', bytes: 0, baud: null }));
    setSerial(serialOutput.current);
    setKeyboard(null);
    setMouse(null);
    const stopSerial = ports.map(({ number }) => {
      // Arduino's println ends lines with \r\n; the monitor needs only the \n.
      const decoder = new TextDecoder();
      return running.board.onSerialOutput((byte) => {
        const { text, bytes, baud } = serialOutput.current[number];
        const more = decoder.decode(Uint8Array.of(byte), { stream: true }).replace('\r', '');
        serialOutput.current[number] = { text: (text + more).slice(-SERIAL_KEEP), bytes: bytes + 1, baud };
        serialChanged.current = true;
      }, number);
    });

    const digitalPins = running.board.pins.filter((pin) => pin.digital).map((pin) => pin.name);
    // Arduino boards have an LED on pin 13 and the Pico on GP25; bare chips have none.
    const led = BOARDS[program.board].led;
    let last = performance.now();
    let outputs = running.readOutputs();
    let request = requestAnimationFrame(function step(now) {
      const seconds = Math.min((now - last) / 1000, MAX_FRAME_SECONDS);
      last = now;
      const before = running.board.timeSeconds;
      if (debug?.mode === 'stepping') {
        const until = performance.now() + STEP_FRAME_MS;
        while (debug.mode === 'stepping' && performance.now() < until) debug.run(STEP_SLICE_SECONDS);
      } else if (debug) debug.run(seconds);
      else running.board.run(seconds);
      // While paused no chip time passes, so a dimmed LED would show only its level at that instant. Keep the last
      // measurement instead.
      if (running.board.timeSeconds > before) outputs = running.readOutputs();
      for (const { number } of ports) {
        const baud = running.board.serialBaud?.(number) ?? null;
        if (baud === serialOutput.current[number].baud) continue;
        serialOutput.current[number] = { ...serialOutput.current[number], baud };
        serialChanged.current = true;
      }
      if (serialChanged.current) setSerial([...serialOutput.current]);
      serialChanged.current = false;
      // The computer finds a keyboard or mouse as it enumerates the board, a moment after it starts.
      const { keyboard, mouse } = running.board;
      if (keyboard) setKeyboard({ text: keyboard.text, lastKey: keyboard.lastKey });
      if (mouse) setMouse({ x: mouse.x, y: mouse.y, buttons: mouse.buttons, wheel: mouse.wheel, clicks: mouse.clicks });
      setFrame({
        simSeconds: running.board.timeSeconds,
        led: led !== undefined && running.board.isHigh(led),
        outputs,
        levels: Object.fromEntries(digitalPins.map((pin) => [pin, running.board.level(pin)])),
        debug: debug && {
          mode: debug.mode,
          current: debug instanceof FlowchartDebugger ? debug.current : null,
          line: debug instanceof CodeDebugger ? debug.current : null,
          file: debug instanceof CodeDebugger ? debug.currentFile : null,
          canStepOut: debug instanceof CodeDebugger && debug.canStepOut,
          watch: debug instanceof CodeDebugger ? debug.readWatch() : null,
          variables: debug instanceof FlowchartDebugger ? debug.readVariables() : {},
          inputs: Object.fromEntries(running.inputs),
        },
      });
      request = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(request);
      stopSerial.forEach((stop) => stop());
      running.disconnect();
      circuit.current = null;
      debuggerRef.current = null;
      setFrame(STOPPED);
    };
  }, [program, eeproms]);

  // Knob turns don't rewire: they go through setInput.
  const wiring = parts.map((part) => `${part.id}=${wiringKey(part)}`).join(' ');
  useEffect(() => {
    circuit.current?.connect(latest.current.parts);
  }, [wiring]);

  return {
    ...frame,
    serial,
    sendSerial: (text: string, port = 0) => circuit.current?.board.sendSerial(text, port),
    clearSerial: (port = 0) => {
      const output = serialOutput.current[port];
      if (!output) return;
      serialOutput.current[port] = { ...output, text: '' };
      setSerial([...serialOutput.current]);
    },
    keyboard,
    mouse,
    clearKeyboard: () => {
      circuit.current?.board.keyboard?.clear();
      setKeyboard((last) => last && { text: '', lastKey: '' });
    },
    setInput: (partId: string, value: number) => circuit.current?.setInput(partId, value),
    pause: () => debuggerRef.current?.pause(),
    resume: () => debuggerRef.current?.resume(),
    step: () => debuggerRef.current?.step(),
    // Flowcharts step block by block, without calls to step over or out of.
    stepOver: () => {
      if (debuggerRef.current instanceof CodeDebugger) debuggerRef.current.stepOver();
    },
    stepOut: () => {
      if (debuggerRef.current instanceof CodeDebugger) debuggerRef.current.stepOut();
    },
  };
}

/** Sets the serial monitor's rate on each of `board`'s ports: MONITOR_BAUD, or the port's own in `bauds`. */
function setMonitorBauds(board: Board, bauds: ReadonlyMap<number, number>) {
  board.setMonitorBaud?.(MONITOR_BAUD);
  for (const [port, baud] of bauds) board.setMonitorBaud?.(baud, port);
}

function setBreakpoints(
  debug: FlowchartDebugger | CodeDebugger,
  { breakpoints, lineBreakpoints, fileBreakpoints }: {
    breakpoints: ReadonlySet<string>;
    lineBreakpoints: ReadonlySet<number>;
    fileBreakpoints: ReadonlyMap<string, ReadonlySet<number>>;
  },
) {
  if (debug instanceof FlowchartDebugger) debug.breakpoints = breakpoints;
  else {
    debug.breakpoints = lineBreakpoints;
    debug.fileBreakpoints = fileBreakpoints;
  }
}
