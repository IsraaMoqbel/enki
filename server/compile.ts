import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COMPILED_BOARD_IDS,
  PIC_CLOCK_HZ,
  type CompiledBoardId,
  type CompileOptions,
  type CompileResponse,
  type Diagnostic,
  type LineAddress,
  type PicBoardId,
  type VariableLocation,
} from '../shared/compileApi.ts';
import { librariesFor } from '../shared/libraries.ts';
import { programFilesProblem, type ProgramFile, type ProgramLanguage } from '../shared/programFiles.ts';
import { AVR_DATA_OFFSET, parseFunctions } from './dwarf.ts';
import { parsePicFunctions } from './picLocals.ts';

/** Arduino boards, by the FQBN arduino-cli compiles for. */
const FQBN: Record<Exclude<CompiledBoardId, PicBoardId>, string> = {
  uno: 'arduino:avr:uno',
  nano: 'arduino:avr:nano:cpu=atmega328',
  mega: 'arduino:avr:mega:cpu=atmega2560',
  leonardo: 'arduino:avr:leonardo',
  // A bare ATmega328P with a 16 MHz crystal runs the same code as an Uno. On its internal 8 MHz oscillator, it runs the
  // same code as a Pro Mini at 8 MHz, whose crystal only changes the fuses.
  atmega328p: 'arduino:avr:uno',
  atmega328p8: 'arduino:avr:pro:cpu=8MHzatmega328',
  // ATTinyCore, internal 8 MHz oscillator (see the Dockerfile).
  attiny85: 'ATTinyCore:avr:attinyx5:chip=85,clock=8internal',
};

const ARDUINO_USER = process.env.ARDUINO_DIRECTORIES_USER ?? '/opt/arduino/user';
/**
 * Libraries of a board's core that a sketch for it must use rather than the Library Manager's of the same name, which
 * arduino-cli would pick: the Servo library needs a 16-bit Timer1, and ATTinyCore's own works with the ATtiny85's.
 */
const BOARD_LIBRARIES: Partial<Record<keyof typeof FQBN, string[]>> = {
  attiny85: [`${ARDUINO_USER}/hardware/ATTinyCore/avr/libraries/Servo`],
};

/** PIC boards, by the processor SDCC compiles for. */
const PIC_PROCESSOR: Record<PicBoardId, string> = {
  pic16f877a: '16f877a',
  pic16f84a: '16f84a',
  pic18f4550: '18f4550',
};
/** Each PIC's RAM in bytes and program memory in words, for saying what a program didn't fit in. */
const PIC_MEMORY: Record<PicBoardId, { ram: number; program: number }> = {
  pic16f877a: { ram: 368, program: 8192 },
  pic16f84a: { ram: 68, program: 1024 },
  pic18f4550: { ram: 2048, program: 16384 },
};

const ARDUINO_CLI = process.env.ARDUINO_CLI ?? 'arduino-cli';
const AVR_NM = process.env.AVR_NM ?? 'avr-nm';
const AVR_OBJDUMP = process.env.AVR_OBJDUMP ?? 'avr-objdump';
const SDCC = process.env.SDCC ?? 'sdcc';
const GPASM = process.env.GPASM ?? 'gpasm';
const GPLINK = process.env.GPLINK ?? 'gplink';
const GPLIB = process.env.GPLIB ?? 'gplib';
/** SDCC's own libsdcc.lib for its PIC14 and PIC16 (PIC18) ports: arithmetic the chips have no instructions for. */
const SDCC_PIC14_LIB = process.env.SDCC_PIC14_LIB ?? '/opt/sdcc/share/sdcc/lib/pic14';
const SDCC_PIC16_LIB = process.env.SDCC_PIC16_LIB ?? '/opt/sdcc/share/sdcc/lib/pic16';
/**
 * Enki's PIC files: the headers programs include, the register definitions libsdcc needs, the library (lib/), the
 * PIC18's start-up code, and the equates and linker scripts gputils needs.
 */
const PIC_DIR = fileURLToPath(new URL('pic/', import.meta.url));
const TIMEOUT_MS = 60_000;
/**
 * Compiles a sketch for the debugger: with -Og, which keeps a line for each statement where -Os merges and drops them
 * (setup() has none left). These flags come after the platform's -Os, so they win. The core cached from -Os builds is
 * used as it is: it holds code for link-time optimization, which the link, with -Og, compiles.
 */
const DEBUG_BUILD = ['compiler.c.extra_flags', 'compiler.cpp.extra_flags', 'compiler.c.elf.extra_flags'].flatMap(
  (property) => ['--build-property', `${property}=-Og`],
);

/** Whether `value` is a board the server compiles for: any but the Pico, which runs Python as it is. */
export function isBoardId(value: unknown): value is CompiledBoardId {
  return (COMPILED_BOARD_IDS as readonly unknown[]).includes(value);
}

/**
 * Compiles a program for `board`: an Arduino sketch with arduino-cli, or a C program for a PIC with SDCC, with `files`
 * of the user's own beside it. Compile errors are a normal result; it throws only if the compiler can't run, or a
 * file's name isn't one programFilesProblem allows. With `symbols`, also returns where the program's global variables
 * are in memory; with `lines`, compiles it for the debugger and returns where its lines and local variables are, in
 * the program itself. A program that only fits the chip compiled as usual is compiled so, without them.
 */
export async function compileSketch(source: string, board: CompiledBoardId, options: CompileOptions = {}): Promise<CompileResponse> {
  const { symbols = false, lines = false, files = [] } = options;
  // The names become paths in the work folder.
  const problem = programFilesProblem(files, compiledLanguage(board));
  if (problem) throw new Error(problem);
  const compile = (debug: boolean) =>
    isPic(board) ? compilePic(source, files, board, symbols, debug) : compileArduino(source, files, board, symbols, debug);
  const result = await compile(lines);
  if (result.ok || !lines || !TOO_BIG.test(result.output)) return result;
  const usual = await compile(false);
  return usual.ok ? { ...usual, tooBigToDebug: true } : usual;
}

/** What arduino-cli, avr-gcc's linker and gplink say of a program that doesn't fit the chip's program memory or RAM. */
const TOO_BIG =
  /Sketch too big|section exceeds available space|Not enough memory|will not fit in region|overflowed by|No target memory available/;

function isPic(board: CompiledBoardId): board is PicBoardId {
  return Object.hasOwn(PIC_CLOCK_HZ, board);
}

/** What programs for `board` are written in: C on a PIC, else an Arduino sketch. */
export function compiledLanguage(board: CompiledBoardId): Exclude<ProgramLanguage, 'python'> {
  return isPic(board) ? 'c' : 'arduino';
}

/** Whether SDCC compiles for the chip with its PIC16 port, which is for the PIC18 family. */
function isPic18(board: PicBoardId): boolean {
  return PIC_PROCESSOR[board].startsWith('18');
}

async function compileArduino(
  source: string,
  files: readonly ProgramFile[],
  board: keyof typeof FQBN,
  symbols: boolean,
  lines: boolean,
): Promise<CompileResponse> {
  const workDir = await mkdtemp(join(tmpdir(), 'enki-'));
  // arduino-cli requires the .ino file to be named after its folder.
  const sketchDir = join(workDir, 'sketch');
  const outDir = join(workDir, 'out');
  try {
    await mkdir(sketchDir);
    await writeFile(join(sketchDir, 'sketch.ino'), source);
    // arduino-cli compiles the .cpp files in the sketch's folder with it.
    await writeFiles(sketchDir, files);
    // Without colors, the output shows as plain text in the app.
    const debug = lines ? DEBUG_BUILD : [];
    const libraries = (BOARD_LIBRARIES[board] ?? []).flatMap((path) => ['--library', path]);
    const compile = ['compile', '--no-color', '--fqbn', FQBN[board], ...debug, ...libraries];
    const result = await run(ARDUINO_CLI, [...compile, '--output-dir', outDir, sketchDir]);
    const output = result.output.replaceAll(`${workDir}/`, '');
    const diagnostics = explainMissingHeaders(parseDiagnostics(output), board, files);
    if (result.failed) return { ok: false, diagnostics, output };
    const hex = await readFile(join(outDir, 'sketch.ino.hex'), 'utf8');
    const elf = join(outDir, 'sketch.ino.elf');
    // The line table, and the debug information and location lists that say where local variables are.
    const dump = (section: string) => run(AVR_OBJDUMP, [`--dwarf=${section}`, elf]);
    const [nm, table, info, loc] = await Promise.all([
      symbols ? run(AVR_NM, ['--print-size', '--defined-only', elf]) : null,
      ...(lines ? ['decodedline', 'info', 'loc'].map(dump) : [null, null, null]),
    ]);
    const sketchLines = table && parseLines(table.output, files.map((file) => file.name));
    return {
      ok: true,
      hex,
      diagnostics,
      ...(nm && { symbols: parseSymbols(nm.output) }),
      ...(sketchLines && { lines: sketchLines, functions: parseFunctions(info!.output, loc!.output, sketchLines) }),
    };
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
 * Reads where the lines of the sketch, and of the user's own `files` beside it, start from avr-objdump's decoded line
 * table, such as "sketch.ino   7   0x2b8", in bytes there and in words in the result. The table lists each file under
 * its path, such as "/tmp/enki-x/sketch/lights.cpp:", which tells the user's files from a library's of the same name.
 * Where lines start at the same address, as a function's opening line and its first statement do, the last one listed
 * is the one that runs.
 */
export function parseLines(output: string, files: readonly string[] = []): LineAddress[] {
  const own = new Set(['sketch.ino', ...files]);
  const lines = new Map<number, LineAddress>();
  let folder = '';
  for (const text of output.split('\n')) {
    const path = /^(\/\S*\/)[^/\s]+:$/.exec(text);
    if (path) folder = path[1];
    const row = /^(\S+)\s+(\d+)\s+0x([0-9a-f]+)\s*$/.exec(text);
    if (!row || !own.has(row[1]) || !folder.endsWith('/sketch/')) continue;
    const address = Number.parseInt(row[3], 16) / 2;
    lines.set(address, { address, line: Number(row[2]), ...(row[1] !== 'sketch.ino' && { file: row[1] }) });
  }
  return [...lines.values()].sort((a, b) => a.address - b.address);
}

/** Writes `files` in `folder`, under their own names. */
async function writeFiles(folder: string, files: readonly ProgramFile[]): Promise<void> {
  await Promise.all(files.map((file) => writeFile(join(folder, file.name), file.text)));
}

/**
 * Compiles a C program for a PIC with SDCC, each of its own .c files with it, together with Enki's runtime
 * (server/pic), then assembles and links them with gputils. For the debugger, the program's lines come from gplink's
 * listing (see parsePicLines), and its local variables from SDCC's notes (see picDebugOptions).
 */
async function compilePic(
  source: string,
  files: readonly ProgramFile[],
  board: PicBoardId,
  symbols: boolean,
  lines: boolean,
): Promise<CompileResponse> {
  const processor = PIC_PROCESSOR[board];
  const library = await picLibrary(board);
  const workDir = await mkdtemp(join(tmpdir(), 'enki-'));
  try {
    await writeFile(join(workDir, 'sketch.c'), source);
    await writeFiles(workDir, files);
    const units = ['sketch', ...files.filter((file) => file.name.endsWith('.c')).map((file) => basename(file.name, '.c'))];
    const debug = lines ? picDebugOptions(board) : [];
    const compiled = await Promise.all(
      units.map((unit) => run(SDCC, [...sdccOptions(board), ...debug, '-S', `${unit}.c`], workDir)),
    );
    const output = compiled.map((result) => result.output).join('');
    const diagnostics = parseSdccDiagnostics(output);
    if (compiled.some((result) => result.failed)) return { ok: false, diagnostics, output };
    // Assembly errors can come from the program's own inline assembly, and link errors from running out of memory.
    for (const unit of units) {
      const assembled = await run(GPASM, ['-c', '-I', PIC_DIR, '-o', `${unit}.o`, `${unit}.asm`], workDir);
      if (assembled.failed) return { ok: false, diagnostics, output: assembled.output };
    }
    const lkr = join(PIC_DIR, `${processor}.lkr`);
    // Every program links the chip's registers (and on a PIC18, Enki's start-up code); the libraries give what's used.
    const objects = [...units.map((unit) => `${unit}.o`), ...picObjects(board).map((object) => join(library, object))];
    objects.push(join(library, 'enki.lib'), 'libsdcc.lib');
    const sdccLibrary = isPic18(board) ? SDCC_PIC16_LIB : SDCC_PIC14_LIB;
    // -m writes a map of where everything went, which has the variables' addresses. The listing, sketch.lst, has
    // each instruction's address.
    const linked = await run(GPLINK, ['-w', '-m', '-s', lkr, '-I', sdccLibrary, '-o', 'sketch.hex', ...objects], workDir);
    if (linked.failed) return { ok: false, diagnostics, output: explainLinkError(linked.output, board) };
    const read = (file: string) => readFile(join(workDir, file), 'utf8');
    const [hex, map, listing, assemblies, dumps] = await Promise.all([
      read('sketch.hex'),
      read('sketch.map'),
      lines ? read('sketch.lst') : null,
      Promise.all(units.map((unit) => read(`${unit}.asm`))),
      lines ? Promise.all(units.map((unit) => read(`${unit}.dumprassgn`))) : null,
    ]);
    const sketchLines = listing !== null ? parsePicLines(listing, files.map((file) => file.name)) : null;
    // Each C file's functions, from what SDCC wrote for it and its lines.
    const functions = (lines: LineAddress[]) =>
      units.flatMap((unit, i) => {
        const own = lines.filter(({ file }) => (file ?? 'sketch.c') === `${unit}.c`);
        return parsePicFunctions(dumps![i], assemblies[i], map, own, isPic18(board), unit);
      });
    return {
      ok: true,
      hex,
      diagnostics,
      ...(symbols && { symbols: parsePicSymbols(map, assemblies.join('\n'), units) }),
      ...(sketchLines && { lines: sketchLines, functions: functions(sketchLines) }),
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/**
 * Reads where the program's lines start from gplink's listing. SDCC notes the C line each statement's assembly comes
 * from, such as ';	.line	13; "sketch.c"	TRISB = 0;' (without the quotes on a PIC18), and the listing puts each
 * instruction's address before it, such as '0000d5   1683     bsf     0x03, 0x5'. A line starts at the first instruction
 * after its note; where notes follow each other with no instruction between, the last is the one that runs.
 */
export function parsePicLines(listing: string, files: readonly string[] = []): LineAddress[] {
  const own = new Set(['sketch.c', ...files]);
  const lines = new Map<number, LineAddress>();
  let noted: { line: number; file: string } | null = null;
  for (const text of listing.split('\n')) {
    const note = /;\s*\.line\s+(\d+);\s*"?([^"\s]+)"?\s/.exec(text);
    if (note) {
      // Another file's note, such as Enki's library's, ends the line before it too.
      noted = own.has(note[2]) ? { line: Number(note[1]), file: note[2] } : null;
      continue;
    }
    const instruction = /^([0-9a-f]{6})\s+[0-9a-f]{4}\s/.exec(text);
    if (instruction && noted !== null) {
      const address = Number.parseInt(instruction[1], 16);
      lines.set(address, { address, line: noted.line, ...(noted.file !== 'sketch.c' && { file: noted.file }) });
      noted = null;
    }
  }
  return [...lines.values()].sort((a, b) => a.address - b.address);
}

/**
 * SDCC's options for a board: its PIC14 port for the PIC16 chips, its PIC16 port for the PIC18F4550. delay_ms.c times
 * its loops by _XTAL_FREQ, the board's crystal. --no-pcode-opt turns off the PIC14 port's pCode optimizer, which SDCC
 * itself calls "slightly faulty": in 4.5.0 it drops loads of W that are still needed, which turned `256 - period` into
 * `256 - count` in tone.c.
 */
function sdccOptions(board: PicBoardId): string[] {
  const include = join(PIC_DIR, 'include');
  const clock = `-D_XTAL_FREQ=${PIC_CLOCK_HZ[board]}`;
  const port = isPic18(board) ? ['-mpic16'] : ['-mpic14', '--no-pcode-opt'];
  return [...port, `-p${PIC_PROCESSOR[board]}`, '--no-warn-non-free', '-I', include, clock];
}

/**
 * SDCC's options for compiling a program for the debugger, which write where its local variables are (see
 * parsePicFunctions): --dump-i-code writes SDCC's intermediate code with notes of the registers each is in, and on
 * the PIC14 port --debug-xtra writes in the assembly the name each of those registers ends up with. Neither changes
 * the code. --noinduction does, a little: induction-variable optimization moves a local that counts in a loop, such as
 * `n++`, into a temporary without its name.
 */
function picDebugOptions(board: PicBoardId): string[] {
  return ['--dump-i-code', '--noinduction', ...(isPic18(board) ? [] : ['--debug-xtra'])];
}

/** The objects every program for a board links, from its library folder: its registers, and a PIC18's start-up code. */
function picObjects(board: PicBoardId): string[] {
  return [`registers-${PIC_PROCESSOR[board]}.o`, ...(isPic18(board) ? ['startup18.o'] : [])];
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
  await Promise.all(picObjects(board).map((object) => build(join(PIC_DIR, `${basename(object, '.o')}.c`))));
  const archived = await run(GPLIB, ['-c', 'enki.lib', ...objects], folder);
  if (archived.failed) throw new Error(`Enki's PIC library didn't build:\n${archived.output}`);
  return folder;
}

/**
 * Says what a program that gplink couldn't place didn't fit in. gplink names the section, such as
 * 'No target memory available for section "UDL_isr_0"': SDCC's PIC14 variables are in UD_, UDL_ and IDD_ sections,
 * its PIC18 ones in udata_ and .idata sections, and the rest are code.
 */
export function explainLinkError(output: string, board: PicBoardId): string {
  const section = /No target memory available for section "([^"]+)"/.exec(output)?.[1];
  if (!section) return output;
  const chip = `PIC${PIC_PROCESSOR[board].toUpperCase()}`;
  const { ram, program } = PIC_MEMORY[board];
  const explained = /^(UD|UDL|IDD)_|^udata_|^\.idata$|^stack_section$/.test(section)
    ? `The program needs more RAM than the ${chip} has (${ram} bytes). Each whole number takes 4 bytes, and SDCC's ` +
      'library takes more for each kind of arithmetic it does, such as % and /. Use fewer variables, or a chip with more RAM.'
    : `The program doesn't fit in the ${chip}'s program memory (${program} words). Decimals take the most; ` +
      'use fewer, or a chip with more program memory.';
  return `${explained}\n\n${output}`;
}

/**
 * Reads the program's global variables: addresses from gplink's map, such as
 * "_count   0x000131   data   extern sketch.asm", and sizes from SDCC's assembly, where a variable is followed by
 * "res 4" or, with a start value, by "db" lines of its bytes (on a PIC18 the first is on the variable's own line).
 * Those of the user's other C files too, given their `units` (names without .c) and their assembly with the program's.
 */
export function parsePicSymbols(map: string, assembly: string, units: readonly string[] = ['sketch']): Record<string, VariableLocation> {
  const sizes = new Map<string, number>();
  for (const [, name, size] of assembly.matchAll(/^_(\w+)\s+res\s+(\d+)\s*$/gm)) sizes.set(name, Number(size));
  for (const [, name, bytes] of assembly.matchAll(/^_(\w+)[ \t]*\n?((?:[ \t]+db[ \t]+.*(?:\n|$))+)/gm)) {
    sizes.set(name, bytes.split(/[,\n]/).filter((part) => /0x[0-9a-f]+/i.test(part)).length);
  }
  const symbols: Record<string, VariableLocation> = {};
  for (const [, name, address, unit] of map.matchAll(/^\s*_(\w+)\s+0x([0-9a-f]+)\s+data\s+extern\s+(\w+)\.asm\s*$/gm)) {
    const size = sizes.get(name);
    if (size && units.includes(unit)) symbols[name] = { address: Number.parseInt(address, 16), size };
  }
  return symbols;
}

/**
 * Extracts SDCC's messages about the program and the user's own files, such as
 * "sketch.c:7: error 20: Undefined identifier 'x'" or "helpers.h:3: syntax error: token -> 'int' ; column 7". The
 * preprocessor's messages have a column of their own. A header two .c files include has its errors once.
 */
export function parseSdccDiagnostics(output: string): Diagnostic[] {
  const seen = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  for (const [text, file, line, column, kind, message] of output.matchAll(SDCC_DIAGNOSTIC)) {
    if (seen.has(text)) continue;
    seen.add(text);
    const syntax = /^(.*?) ; column (\d+)$/.exec(message);
    diagnostics.push({
      ...(file !== 'sketch.c' && { file }),
      line: Number(line),
      column: Number(column ?? syntax?.[2] ?? 1),
      severity: kind === 'warning' ? 'warning' : 'error',
      message: kind === 'syntax error' ? `syntax error: ${syntax?.[1] ?? message}` : message,
    });
  }
  return diagnostics;
}

/**
 * Says what a sketch can include where it includes a header that isn't there, of which gcc says only
 * "Foo.h: No such file or directory": the libraries Enki has for the board, or the one whose header differs only in
 * capitals (Servo.h for servo.h), as the server's file names are told apart by them.
 */
export function explainMissingHeaders(
  diagnostics: Diagnostic[],
  board: CompiledBoardId,
  files: readonly ProgramFile[] = [],
): Diagnostic[] {
  const libraries = librariesFor(board);
  const headers = [...libraries.flatMap((library) => library.includes), ...files.map((file) => file.name)];
  return diagnostics.map((diagnostic) => {
    const header = /^(.+): No such file or directory$/.exec(diagnostic.message)?.[1];
    if (header === undefined) return diagnostic;
    const meant = headers.find((name) => name.toLowerCase() === header.toLowerCase());
    const names = libraries.map((library) => library.name);
    const message = meant
      ? `There’s no ${header}: did you mean ${meant}? Capitals count.`
      : `There’s no ${header}, beside the sketch or in a library Enki has. Enki has these libraries: ` +
        `${names.slice(0, -1).join(', ')} and ${names.at(-1)}.`;
    return { ...diagnostic, message };
  });
}

// Files in the work folder are named as programFilesProblem allows; Enki's own headers are named by their full paths.
const SDCC_DIAGNOSTIC = /^(\w+\.[ch]):(\d+):(?:(\d+):)? (?:fatal )?(error|warning|syntax error)(?: \d+)?: (.+)$/gm;

const DIAGNOSTIC = /^sketch\/(\w+\.(?:ino|h|cpp)):(\d+):(\d+): (?:fatal )?(error|warning): (.+)$/gm;

/**
 * Extracts gcc messages about the sketch and the user's own files in its folder. Paths in `output` must already be
 * relative to the work folder.
 */
export function parseDiagnostics(output: string): Diagnostic[] {
  const seen = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  for (const [text, file, line, column, severity, message] of output.matchAll(DIAGNOSTIC)) {
    // arduino-cli preprocesses the sketch before compiling it, and a header is compiled with each file that includes
    // it, so some errors are reported more than once.
    if (seen.has(text)) continue;
    seen.add(text);
    diagnostics.push({
      ...(file !== 'sketch.ino' && { file }),
      line: Number(line),
      column: Number(column),
      severity: severity as Diagnostic['severity'],
      message,
    });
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
