import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOARD_IDS,
  PIC_CLOCK_HZ,
  type BoardId,
  type CompileResponse,
  type Diagnostic,
  type PicBoardId,
  type VariableLocation,
} from '../shared/compileApi.ts';

/** Arduino boards, by the FQBN arduino-cli compiles for. */
const FQBN: Record<Exclude<BoardId, PicBoardId>, string> = {
  uno: 'arduino:avr:uno',
  nano: 'arduino:avr:nano:cpu=atmega328',
  mega: 'arduino:avr:mega:cpu=atmega2560',
  // A bare ATmega328P with a 16 MHz crystal runs the same code as an Uno.
  atmega328p: 'arduino:avr:uno',
  // ATTinyCore, internal 8 MHz oscillator (see the Dockerfile).
  attiny85: 'ATTinyCore:avr:attinyx5:chip=85,clock=8internal',
};

/** PIC boards, by the processor SDCC compiles for. */
const PIC_PROCESSOR: Record<PicBoardId, string> = { pic16f877a: '16f877a', pic16f84a: '16f84a' };
/** Each PIC's RAM in bytes and program memory in words, for saying what a program didn't fit in. */
const PIC_MEMORY: Record<PicBoardId, { ram: number; program: number }> = {
  pic16f877a: { ram: 368, program: 8192 },
  pic16f84a: { ram: 68, program: 1024 },
};

const ARDUINO_CLI = process.env.ARDUINO_CLI ?? 'arduino-cli';
const AVR_NM = process.env.AVR_NM ?? 'avr-nm';
const SDCC = process.env.SDCC ?? 'sdcc';
const GPASM = process.env.GPASM ?? 'gpasm';
const GPLINK = process.env.GPLINK ?? 'gplink';
const GPLIB = process.env.GPLIB ?? 'gplib';
/** SDCC's own PIC14 library (libsdcc.lib), for arithmetic the chip has no instructions for. */
const SDCC_PIC14_LIB = process.env.SDCC_PIC14_LIB ?? '/opt/sdcc/share/sdcc/lib/pic14';
/**
 * Enki's PIC files: the headers programs include, the register definitions libsdcc needs, the library (lib/), and the
 * equates and linker script gputils needs.
 */
const PIC_DIR = fileURLToPath(new URL('pic/', import.meta.url));
const TIMEOUT_MS = 60_000;
// AVR programs put data memory at this address in the compiled file, to tell it apart from program memory.
const AVR_DATA_OFFSET = 0x800000;

export function isBoardId(value: unknown): value is BoardId {
  return (BOARD_IDS as readonly unknown[]).includes(value);
}

/**
 * Compiles a program for `board`: an Arduino sketch with arduino-cli, or a C program for a PIC with SDCC. Compile
 * errors are a normal result; it throws only if the compiler can't run. With `symbols`, also returns where an
 * Arduino sketch's global variables are in memory.
 */
export async function compileSketch(source: string, board: BoardId, symbols = false): Promise<CompileResponse> {
  return isPicBoard(board) ? compilePic(source, board, symbols) : compileArduino(source, board, symbols);
}

function isPicBoard(board: BoardId): board is PicBoardId {
  return Object.hasOwn(PIC_CLOCK_HZ, board);
}

async function compileArduino(source: string, board: keyof typeof FQBN, symbols: boolean): Promise<CompileResponse> {
  const workDir = await mkdtemp(join(tmpdir(), 'enki-'));
  // arduino-cli requires the .ino file to be named after its folder.
  const sketchDir = join(workDir, 'sketch');
  const outDir = join(workDir, 'out');
  try {
    await mkdir(sketchDir);
    await writeFile(join(sketchDir, 'sketch.ino'), source);
    // Without colors, the output shows as plain text in the app.
    const result = await run(ARDUINO_CLI, ['compile', '--no-color', '--fqbn', FQBN[board], '--output-dir', outDir, sketchDir]);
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

/**
 * Compiles a C program for a PIC with SDCC, together with Enki's runtime (server/pic), then assembles and links it
 * with gputils.
 */
async function compilePic(source: string, board: PicBoardId, symbols: boolean): Promise<CompileResponse> {
  const processor = PIC_PROCESSOR[board];
  const library = await picLibrary(board);
  const workDir = await mkdtemp(join(tmpdir(), 'enki-'));
  try {
    await writeFile(join(workDir, 'sketch.c'), source);
    const compiled = await run(SDCC, [...sdccOptions(board), '-S', 'sketch.c'], workDir);
    const diagnostics = parseSdccDiagnostics(compiled.output);
    if (compiled.failed) return { ok: false, diagnostics, output: compiled.output };
    // Assembly errors can come from the program's own inline assembly, and link errors from running out of memory.
    const assembled = await run(GPASM, ['-c', '-I', PIC_DIR, '-o', 'sketch.o', 'sketch.asm'], workDir);
    if (assembled.failed) return { ok: false, diagnostics, output: assembled.output };
    const lkr = join(PIC_DIR, `${processor}.lkr`);
    const registers = join(library, `registers-${processor}.o`);
    const objects = ['sketch.o', registers, join(library, 'enki.lib'), 'libsdcc.lib'];
    // -m writes a map of where everything went, which has the variables' addresses.
    const linked = await run(GPLINK, ['-w', '-m', '-s', lkr, '-I', SDCC_PIC14_LIB, '-o', 'sketch.hex', ...objects], workDir);
    if (linked.failed) return { ok: false, diagnostics, output: explainLinkError(linked.output, board) };
    const hex = await readFile(join(workDir, 'sketch.hex'), 'utf8');
    if (!symbols) return { ok: true, hex, diagnostics };
    const [map, assembly] = await Promise.all(['sketch.map', 'sketch.asm'].map((file) => readFile(join(workDir, file), 'utf8')));
    return { ok: true, hex, diagnostics, symbols: parsePicSymbols(map, assembly) };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/**
 * SDCC's options for a board. delay_ms.c times its loops by _XTAL_FREQ, the board's crystal. --no-pcode-opt turns off
 * the PIC14 port's pCode optimizer, which SDCC itself calls "slightly faulty": in 4.5.0 it drops loads of W that are
 * still needed, which turned `256 - period` into `256 - count` in tone.c.
 */
function sdccOptions(board: PicBoardId): string[] {
  const include = join(PIC_DIR, 'include');
  const clock = `-D_XTAL_FREQ=${PIC_CLOCK_HZ[board]}`;
  return ['-mpic14', `-p${PIC_PROCESSOR[board]}`, '--no-warn-non-free', '--no-pcode-opt', '-I', include, clock];
}

const picLibraries = new Map<PicBoardId, Promise<string>>();

/**
 * Builds Enki's PIC library for a board once per server: each file in server/pic/lib becomes an object in enki.lib,
 * so gplink takes only the ones a program uses (SDCC gives every function RAM of its own, and the chip has little),
 * and the chip's registers-<processor>.c becomes an object every program links. Returns the folder they're in.
 */
function picLibrary(board: PicBoardId): Promise<string> {
  let library = picLibraries.get(board);
  if (!library) {
    library = buildPicLibrary(board);
    picLibraries.set(board, library);
    // A failed build is tried again next time.
    library.catch(() => picLibraries.delete(board));
  }
  return library;
}

async function buildPicLibrary(board: PicBoardId): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), `enki-${board}-`));
  const sources = (await readdir(join(PIC_DIR, 'lib'))).filter((file) => file.endsWith('.c'));
  const build = async (source: string) => {
    const name = basename(source, '.c');
    const compiled = await run(SDCC, [...sdccOptions(board), '-S', '-o', `${name}.asm`, source], folder);
    const assemble = ['-c', '-I', PIC_DIR, '-o', `${name}.o`, `${name}.asm`];
    const assembled = compiled.failed ? compiled : await run(GPASM, assemble, folder);
    if (assembled.failed) throw new Error(`Enki's PIC library didn't build:\n${assembled.output}`);
    return `${name}.o`;
  };
  const objects = await Promise.all(sources.map((file) => build(join(PIC_DIR, 'lib', file))));
  await build(join(PIC_DIR, `registers-${PIC_PROCESSOR[board]}.c`));
  const archived = await run(GPLIB, ['-c', 'enki.lib', ...objects], folder);
  if (archived.failed) throw new Error(`Enki's PIC library didn't build:\n${archived.output}`);
  return folder;
}

/**
 * Says what a program that gplink couldn't place didn't fit in. gplink names the section, such as
 * 'No target memory available for section "UDL_isr_0"': SDCC's variables are in UD_, UDL_ and IDD_ sections, and the
 * rest are code.
 */
export function explainLinkError(output: string, board: PicBoardId): string {
  const section = /No target memory available for section "([^"]+)"/.exec(output)?.[1];
  if (!section) return output;
  const chip = `PIC${PIC_PROCESSOR[board].toUpperCase()}`;
  const { ram, program } = PIC_MEMORY[board];
  const explained = /^(UD|UDL|IDD)_/.test(section)
    ? `The program needs more RAM than the ${chip} has (${ram} bytes). Each whole number takes 4 bytes, and SDCC's ` +
      'library takes more for each kind of arithmetic it does, such as % and /. Use fewer variables, or a chip with more RAM.'
    : `The program doesn't fit in the ${chip}'s program memory (${program} words). Decimals take the most; ` +
      'use fewer, or a chip with more program memory.';
  return `${explained}\n\n${output}`;
}

/**
 * Reads the program's global variables: addresses from gplink's map, such as
 * "_count   0x000131   data   extern sketch.asm", and sizes from SDCC's assembly, where a variable is followed by
 * "res 4" or, with a start value, by "db" lines of its bytes.
 */
export function parsePicSymbols(map: string, assembly: string): Record<string, VariableLocation> {
  const sizes = new Map<string, number>();
  for (const [, name, size] of assembly.matchAll(/^_(\w+)\s+res\s+(\d+)\s*$/gm)) sizes.set(name, Number(size));
  for (const [, name, bytes] of assembly.matchAll(/^_(\w+)\s*\n((?:\s+db\s+.*\n)+)/gm)) {
    sizes.set(name, bytes.split(/[,\n]/).filter((part) => /0x[0-9a-f]+/i.test(part)).length);
  }
  const symbols: Record<string, VariableLocation> = {};
  for (const [, name, address] of map.matchAll(/^\s*_(\w+)\s+0x([0-9a-f]+)\s+data\s+extern\s+sketch\.asm\s*$/gm)) {
    const size = sizes.get(name);
    if (size) symbols[name] = { address: Number.parseInt(address, 16), size };
  }
  return symbols;
}

/**
 * Extracts SDCC's messages about the program, such as "sketch.c:7: error 20: Undefined identifier 'x'" or
 * "sketch.c:3: syntax error: token -> 'int' ; column 7". The preprocessor's messages have a column of their own.
 */
export function parseSdccDiagnostics(output: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const [, line, column, kind, message] of output.matchAll(SDCC_DIAGNOSTIC)) {
    const syntax = /^(.*?) ; column (\d+)$/.exec(message);
    diagnostics.push({
      line: Number(line),
      column: Number(column ?? syntax?.[2] ?? 1),
      severity: kind === 'warning' ? 'warning' : 'error',
      message: kind === 'syntax error' ? `syntax error: ${syntax?.[1] ?? message}` : message,
    });
  }
  return diagnostics;
}

const SDCC_DIAGNOSTIC = /^sketch\.c:(\d+):(?:(\d+):)? (?:fatal )?(error|warning|syntax error)(?: \d+)?: (.+)$/gm;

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

function run(command: string, args: string[], cwd?: string): Promise<{ failed: boolean; output: string }> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      // A missing compiler or a timeout is a server problem, not a mistake in the sketch.
      if (error && (error.code === 'ENOENT' || error.killed)) return reject(error);
      resolve({ failed: error !== null, output: stdout + stderr });
    });
  });
}
