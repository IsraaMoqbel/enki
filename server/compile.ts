import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BoardId, CompileResponse, Diagnostic, VariableLocation } from '../shared/compileApi.ts';

const FQBN: Record<BoardId, string> = {
  uno: 'arduino:avr:uno',
  nano: 'arduino:avr:nano:cpu=atmega328',
  mega: 'arduino:avr:mega:cpu=atmega2560',
  // A bare ATmega328P with a 16 MHz crystal runs the same code as an Uno.
  atmega328p: 'arduino:avr:uno',
  // ATTinyCore, internal 8 MHz oscillator (see the Dockerfile).
  attiny85: 'ATTinyCore:avr:attinyx5:chip=85,clock=8internal',
};

const ARDUINO_CLI = process.env.ARDUINO_CLI ?? 'arduino-cli';
const AVR_NM = process.env.AVR_NM ?? 'avr-nm';
const TIMEOUT_MS = 60_000;
// AVR programs put data memory at this address in the compiled file, to tell it apart from program memory.
const AVR_DATA_OFFSET = 0x800000;

export function isBoardId(value: unknown): value is BoardId {
  return typeof value === 'string' && Object.hasOwn(FQBN, value);
}

/**
 * Compiles an Arduino sketch with arduino-cli. Compile errors are a normal result; it throws only if the compiler
 * can't run. With `symbols`, also returns where global variables are in memory.
 */
export async function compileSketch(source: string, board: BoardId, symbols = false): Promise<CompileResponse> {
  const workDir = await mkdtemp(join(tmpdir(), 'enki-'));
  // arduino-cli requires the .ino file to be named after its folder.
  const sketchDir = join(workDir, 'sketch');
  const outDir = join(workDir, 'out');
  try {
    await mkdir(sketchDir);
    await writeFile(join(sketchDir, 'sketch.ino'), source);
    const result = await run(ARDUINO_CLI, ['compile', '--fqbn', FQBN[board], '--output-dir', outDir, sketchDir]);
    const output = result.output.replaceAll(`${workDir}/`, '');
    const diagnostics = parseDiagnostics(output);
    if (result.failed) return { ok: false, diagnostics, output };
    const hex = await readFile(join(outDir, 'sketch.ino.hex'), 'utf8');
    if (!symbols) return { ok: true, hex, diagnostics };
    const nm = await run(AVR_NM, ['--print-size', '--defined-only', join(outDir, 'sketch.ino.elf')]);
    return { ok: true, hex, diagnostics, symbols: parseSymbols(nm.output) };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/** Reads global variables from avr-nm output, such as "00800109 00000004 b count". */
export function parseSymbols(output: string): Record<string, VariableLocation> {
  const symbols: Record<string, VariableLocation> = {};
  for (const [, address, size, name] of output.matchAll(/^([0-9a-f]{8}) ([0-9a-f]{8}) [BbDd] (\w+)$/gm)) {
    symbols[name] = { address: Number.parseInt(address, 16) - AVR_DATA_OFFSET, size: Number.parseInt(size, 16) };
  }
  return symbols;
}

const DIAGNOSTIC = /^sketch\/sketch\.ino:(\d+):(\d+): (?:fatal )?(error|warning): (.+)$/gm;

/** Extracts gcc messages about the sketch. Paths in `output` must already be relative to the work folder. */
export function parseDiagnostics(output: string): Diagnostic[] {
  const seen = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  for (const [text, line, column, severity, message] of output.matchAll(DIAGNOSTIC)) {
    // arduino-cli preprocesses the sketch before compiling it, so some errors are reported twice.
    if (seen.has(text)) continue;
    seen.add(text);
    diagnostics.push({ line: Number(line), column: Number(column), severity: severity as Diagnostic['severity'], message });
  }
  return diagnostics;
}

function run(command: string, args: string[]): Promise<{ failed: boolean; output: string }> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      // A missing compiler or a timeout is a server problem, not a mistake in the sketch.
      if (error && (error.code === 'ENOENT' || error.killed)) return reject(error);
      resolve({ failed: error !== null, output: stdout + stderr });
    });
  });
}
