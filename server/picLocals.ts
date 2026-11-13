import type { DwarfOperation, LineAddress, LocalVariable, SketchFunction, ValueType } from '../shared/compileApi.ts';

/** A local variable as SDCC's notes have it so far. */
interface Noted {
  name: string;
  type: ValueType;
  /** Where it's kept in data memory all through its function, as an array is. */
  address?: number;
  /** Where it's kept the rest of the time: in registers, over intermediate code from `start` to `end`. */
  ranges: { start: number; end: number; registers: string[] }[];
}

/**
 * Reads a PIC program's functions and their local variables from what SDCC and gplink write when it's compiled for
 * the debugger (see picDebugOptions in compile.ts):
 *
 * - SDCC's intermediate code after register allocation (sketch.dumprassgn), one instruction a line, with its C line
 *   and its number in the function, such as `sketch.c(l15:s9:k7:…)`. A local SDCC keeps in registers is noted where
 *   it's used, such as `iTemp0 [k2 lr3:18 so:0]{…}{int fixed}{ sir@ _main_total_10000_6}[r0x104A r0x104B ]`: it's
 *   in those registers, low byte first, from instruction 3 to 18 (between them, others can have the registers). One
 *   in memory, such as an array, is noted by its name: `_main_notes_10000_7 [k2 …]{…}{unsigned-char [3] fixed}`.
 * - On the PIC14 port, the names the registers get in the assembly (sketch.asm), which aren't those in the notes:
 *   `CLRF r0x1006 ;…,rIdx=r0x104A` (SDCC's --debug-xtra). The PIC16 port's are the same.
 * - gplink's map (sketch.map): each function's code section, such as `S_sketch__main code 0x000110 program 0x0000c4`
 *   (its size in bytes), and the addresses of the registers and of locals in memory.
 *
 * A local's value is readable where the program pauses, at the start of one of its lines (`lines`), when it was put in
 * its registers before the instructions there and is used from them on, so a function's parameters aren't at its
 * opening line, which receives them. Addresses are in the units of the chip's program counter, as `lines`: words on a
 * PIC16, bytes on a PIC18. Those are the program's own file's, sketch.c; for another of its C files, `unit` is its
 * name without .c, which SDCC's files and gplink's map name it by, as `lights.dumprassgn` and `S_lights__blink`.
 */
export function parsePicFunctions(
  dump: string,
  assembly: string,
  map: string,
  lines: readonly LineAddress[],
  pic18: boolean,
  unit = 'sketch',
): SketchFunction[] {
  const addresses = new Map<string, number>();
  const data = new RegExp(`^\\s*(\\S+)\\s+0x([0-9a-f]+)\\s+data\\s+(?:static|extern)\\s+${unit}\\.asm\\s*$`, 'gm');
  for (const [, name, address] of map.matchAll(data)) {
    addresses.set(name, Number.parseInt(address, 16));
  }
  const named = new Map<string, string>();
  for (const [, name, noted] of assembly.matchAll(/^\t\w+\t\(?(r0x[0-9A-F]+)\b[^;\n]*;[^\n]*\brIdx=(r0x[0-9A-F]+)/gm)) {
    named.set(noted, name);
  }
  const registerAddress = (register: string) => addresses.get(pic18 ? register : (named.get(register) ?? ''));

  const lineNotes = new RegExp(`^${unit}\\.c\\(l(\\d+):s(\\d+):[^)]*\\)\\t(.*)$`, 'gm');
  const instructions = [...dump.matchAll(lineNotes)].map(([, line, seq, text]) => ({
    line: Number(line),
    seq: Number(seq),
    text,
  }));

  const functions: SketchFunction[] = [];
  const sections = map.matchAll(
    new RegExp(`^\\s*S_${unit}__(\\w+)\\s+code\\s+0x([0-9a-f]+)\\s+program\\s+0x([0-9a-f]+)\\s*$`, 'gm'),
  );
  for (const [, name, start, size] of new Map([...sections].map((section) => [section[1], section])).values()) {
    const from = Number.parseInt(start, 16);
    const to = from + Number.parseInt(size, 16) / (pic18 ? 1 : 2);
    const starts = lines.filter(({ address }) => address >= from && address < to);
    if (!starts.length) continue;
    const own = new Set(starts.map(({ line }) => line));
    const code = instructions.filter(({ line }) => own.has(line));
    const firsts = firstInstructions(code, starts);
    const locals = notedLocals(name, code, addresses).map((noted): LocalVariable => {
      const variable = { name: noted.name, type: noted.type, from, to };
      if (noted.address !== undefined) {
        return { ...variable, locations: [{ from, to, expression: [{ op: 'address', address: noted.address }] }] };
      }
      const locations = starts.flatMap(({ address }) => {
        // Set before the line starts, and used from there on.
        const first = firsts.get(address);
        const kept = first === undefined ? undefined : noted.ranges.find(({ start, end }) => start < first && first <= end);
        const places = kept?.registers.map(registerAddress) ?? [];
        if (!places.length || places.includes(undefined)) return [];
        const expression = places.flatMap((place): DwarfOperation[] => [
          { op: 'address', address: place! },
          { op: 'piece', size: 1 },
        ]);
        return [{ from: address, to: address + 1, expression }];
      });
      return { ...variable, locations };
    });
    functions.push({ name, from, to, frameBase: [], locals });
  }
  return functions;
}

/**
 * The number of the intermediate instruction each of a function's line starts begins with. Numbered in the order the
 * code runs, its instructions come in runs of one line, as a for loop's line comes before its body and again after
 * it; SDCC notes the line at the start of each run, so the runs with code start at the line starts in turn.
 */
function firstInstructions(
  code: readonly { line: number; seq: number }[],
  starts: readonly LineAddress[],
): Map<number, number> {
  const runs: { line: number; first: number }[] = [];
  for (const { line, seq } of [...code].sort((a, b) => a.seq - b.seq)) {
    if (runs.at(-1)?.line !== line) runs.push({ line, first: seq });
  }
  const firsts = new Map<number, number>();
  let run = 0;
  for (const { address, line } of starts) {
    while (run < runs.length && runs[run].line !== line) run++;
    if (run === runs.length) break;
    firsts.set(address, runs[run++].first);
  }
  return firsts;
}

/** The locals of function `name` that `code`, its intermediate code, notes, in the order it first notes them. */
function notedLocals(name: string, code: readonly { text: string }[], addresses: ReadonlyMap<string, number>): Noted[] {
  const locals = new Map<string, Noted>();
  // SDCC names a local after its function, itself, and its block: _main_total_10000_6.
  const local = (symbol: string) => {
    const match = new RegExp(`^${name}_(\\w+)_\\d+_\\d+$`).exec(symbol);
    return match?.[1];
  };
  const noted = (variable: string, type: string) => {
    let found = locals.get(variable);
    if (!found) locals.set(variable, (found = { name: variable, type: sdccType(type), ranges: [] }));
    return found;
  };
  for (const { text } of code) {
    for (const [, start, end, type, symbol, registers] of text.matchAll(
      /\blr(\d+):(\d+) so:\d+\]\{[^}]*\}\{([^}]*)\}\{ sir@ _(\w+)\}\[([^\]]*)\]/g,
    )) {
      const variable = local(symbol);
      if (variable === undefined) continue;
      const ranges = noted(variable, type).ranges;
      if (!ranges.some((range) => range.start === Number(start))) {
        ranges.push({ start: Number(start), end: Number(end), registers: registers.trim().split(/\s+/) });
      }
    }
    for (const [, symbol, type] of text.matchAll(/(?:^|[^\w])_(\w+) \[k\d+ lr\d+:\d+ so:\d+\]\{[^}]*\}\{([^}]*)\}/g)) {
      const variable = local(symbol);
      const address = addresses.get(`_${symbol}`);
      if (variable !== undefined && address !== undefined) noted(variable, type).address = address;
    }
  }
  return [...locals.values()];
}

/**
 * A type as SDCC's notes write it, such as `unsigned-char fixed`, `long-int fixed`, `int [2] [3] fixed` or
 * `int generic* fixed` (a pointer). SDCC's double is a float.
 */
export function sdccType(text: string): ValueType {
  const words = text.replace(/\s+(fixed|auto|register|static|extern)$/, '').replace(/\b(volatile|const)-/g, '');
  if (words.includes('*')) return { kind: 'other', name: 'pointer' };
  const counts = [...words.matchAll(/\[(\d+)\]/g)].map(([, count]) => Number(count));
  const base = words.replace(/\s*\[\d+\]/g, '').trim();
  return counts.reduceRight<ValueType>((of, count) => ({ kind: 'array', of, count }), baseType(base));
}

const INT_SIZES: Record<string, number> = { char: 1, short: 2, int: 2, long: 4, 'long-long': 8 };

function baseType(base: string): ValueType {
  if (base === 'char') return { kind: 'char' };
  if (base === '_Bool' || base === 'bool') return { kind: 'bool' };
  if (base === 'float' || base === 'double') return { kind: 'float', size: 4 };
  const int = /^(unsigned-|signed-)?(char|short|int|long|long-long)(?:-int)?$/.exec(base);
  if (int) return { kind: 'int', size: INT_SIZES[int[2]], signed: int[1] !== 'unsigned-' };
  return { kind: 'other', name: base };
}
