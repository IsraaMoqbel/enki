import type {
  DwarfOperation,
  LineAddress,
  LocalVariable,
  Located,
  SketchFunction,
  ValueType,
} from '../shared/compileApi.ts';

/** AVR programs put data memory at this address in the compiled file, to tell it apart from program memory. */
export const AVR_DATA_OFFSET = 0x800000;

/** One debug information entry, as avr-objdump --dwarf=info lists it. */
interface Entry {
  offset: number;
  tag: string;
  attributes: Map<string, string>;
  children: Entry[];
}

/**
 * Reads the functions with code on the sketch's `lines`, and their local variables, from avr-objdump's listings of a
 * sketch's debug information (`--dwarf=info`) and location lists (`--dwarf=loc`). Addresses there are in bytes; the
 * result's are in words, as the AVR's program counter counts. A variable the debugger can't read the type of, or an
 * expression it can't work out, is still listed, with an `other` type or without that location.
 */
export function parseFunctions(info: string, loc: string, lines: readonly LineAddress[]): SketchFunction[] {
  const entries = readEntries(info);
  const lists = readLocationLists(loc);
  const types = new Map<number, ValueType>();

  /** An attribute of the entry, or of the one it completes, such as an out-of-line copy's original. */
  const attribute = (entry: Entry, name: string): string | undefined => {
    const own = entry.attributes.get(name);
    if (own !== undefined) return own;
    const origin = entry.attributes.get('DW_AT_abstract_origin') ?? entry.attributes.get('DW_AT_specification');
    const from = origin === undefined ? undefined : entries.get(reference(origin));
    return from && from !== entry ? attribute(from, name) : undefined;
  };

  const typeAt = (offset: number | undefined, seen = new Set<number>()): ValueType => {
    if (offset === undefined) return { kind: 'other', name: 'void' };
    const known = types.get(offset);
    if (known) return known;
    const entry = entries.get(offset);
    if (!entry || seen.has(offset)) return { kind: 'other', name: '?' };
    seen.add(offset);
    const type = readType(entry, (next) => typeAt(next, seen), attribute);
    types.set(offset, type);
    return type;
  };

  const expression = (text: string): DwarfOperation[] | null => parseExpression(text, (offset) => typeAt(offset));

  /** Where an attribute such as DW_AT_location says something is, over the code from `from` to `to`. */
  const located = (value: string | undefined, from: number, to: number): Located[] => {
    if (value === undefined) return [];
    const list = /^0x([0-9a-f]+) \(location list\)/.exec(value);
    if (list) {
      return (lists.get(Number.parseInt(list[1], 16)) ?? []).flatMap((item) => {
        const operations = expression(item.expression);
        return operations ? [{ ...words(item.from, item.to), expression: operations }] : [];
      });
    }
    const block = /byte block:[^(]*\((.*)\)\s*$/.exec(value);
    const operations = block && expression(block[1]);
    return operations ? [{ from, to, expression: operations }] : [];
  };

  const sketchAddresses = lines.map(({ address }) => address);
  const functions: SketchFunction[] = [];
  for (const entry of entries.values()) {
    if (entry.tag !== 'DW_TAG_subprogram') continue;
    const range = codeRange(entry);
    if (!range || !sketchAddresses.some((address) => address >= range.from && address < range.to)) continue;
    const locals: LocalVariable[] = [];
    const collect = (parent: Entry, scope: { from: number; to: number }) => {
      for (const child of parent.children) {
        if (child.tag === 'DW_TAG_lexical_block') {
          // A block over several pieces of code (DW_AT_ranges) counts as its whole parent's.
          collect(child, codeRange(child) ?? scope);
          continue;
        }
        if (child.tag !== 'DW_TAG_variable' && child.tag !== 'DW_TAG_formal_parameter') continue;
        const name = attribute(child, 'DW_AT_name');
        if (name === undefined || attribute(child, 'DW_AT_artificial') !== undefined) continue;
        const type = typeAt(optionalReference(attribute(child, 'DW_AT_type')));
        const constant = child.attributes.get('DW_AT_const_value');
        const locations: Located[] =
          constant !== undefined && /^-?\d+$/.test(constant)
            ? [{ ...scope, expression: [{ op: 'constant', value: Number(constant) }, { op: 'stackValue' }] }]
            : located(child.attributes.get('DW_AT_location'), scope.from, scope.to);
        locals.push({ name: readName(name), type, ...scope, locations });
      }
    };
    collect(entry, range);
    functions.push({
      name: readName(attribute(entry, 'DW_AT_name') ?? '?'),
      ...range,
      frameBase: located(entry.attributes.get('DW_AT_frame_base'), range.from, range.to),
      locals,
    });
  }
  return functions.sort((a, b) => a.from - b.from);
}

/** Reads the listing's entries, by offset, each with its children. */
function readEntries(info: string): Map<number, Entry> {
  const entries = new Map<number, Entry>();
  const parents: Entry[] = [];
  let current: Entry | null = null;
  for (const text of info.split('\n')) {
    const start = /^\s*<(\d+)><([0-9a-f]+)>: Abbrev Number: \d+ \((DW_TAG_\w+)\)/.exec(text);
    if (start) {
      const depth = Number(start[1]);
      current = { offset: Number.parseInt(start[2], 16), tag: start[3], attributes: new Map(), children: [] };
      entries.set(current.offset, current);
      parents[depth - 1]?.children.push(current);
      parents[depth] = current;
      parents.length = depth + 1;
      continue;
    }
    // "Abbrev Number: 0" ends a list of children; the depths say so already.
    if (/^\s*<\d+><[0-9a-f]+>: Abbrev Number: 0/.test(text)) current = null;
    const attribute = /^\s+<[0-9a-f]+>\s+(DW_AT_\w+)\s*:\s?(.*)$/.exec(text);
    if (attribute && current) current.attributes.set(attribute[1], attribute[2].trim());
  }
  return entries;
}

/** Reads avr-objdump's location lists, by the offset of each list's first entry. Addresses stay in bytes. */
function readLocationLists(loc: string): Map<number, { from: number; to: number; expression: string }[]> {
  const lists = new Map<number, { from: number; to: number; expression: string }[]>();
  let list: { from: number; to: number; expression: string }[] | null = null;
  for (const text of loc.split('\n')) {
    const item = /^\s+([0-9a-f]{8}) ([0-9a-f]{8}) ([0-9a-f]{8}) \((.*)\)\s*$/.exec(text);
    if (item) {
      if (!list) {
        list = [];
        lists.set(Number.parseInt(item[1], 16), list);
      }
      const [from, to] = [Number.parseInt(item[2], 16), Number.parseInt(item[3], 16)];
      if (item[4] !== 'base address' && to > from) list.push({ from, to, expression: item[4] });
    } else if (/^\s+[0-9a-f]{8} <End of list>/.test(text)) {
      list = null;
    }
  }
  return lists;
}

function readType(
  entry: Entry,
  typeAt: (offset: number | undefined) => ValueType,
  attribute: (entry: Entry, name: string) => string | undefined,
): ValueType {
  const name = readName(attribute(entry, 'DW_AT_name') ?? '');
  const size = Number(entry.attributes.get('DW_AT_byte_size') ?? 0);
  const inner = optionalReference(entry.attributes.get('DW_AT_type'));
  switch (entry.tag) {
    case 'DW_TAG_base_type': {
      const encoding = /\((.+)\)/.exec(entry.attributes.get('DW_AT_encoding') ?? '')?.[1];
      if (encoding === 'boolean') return { kind: 'bool' };
      if (encoding === 'float') return { kind: 'float', size };
      if (name === 'char') return { kind: 'char' };
      if (encoding === 'signed' || encoding === 'signed char') return { kind: 'int', size, signed: true };
      if (encoding === 'unsigned' || encoding === 'unsigned char') return { kind: 'int', size, signed: false };
      return { kind: 'other', name };
    }
    case 'DW_TAG_typedef':
    case 'DW_TAG_const_type':
    case 'DW_TAG_volatile_type':
      return typeAt(inner);
    case 'DW_TAG_enumeration_type':
      return { kind: 'int', size, signed: true };
    case 'DW_TAG_array_type': {
      // int grid[2][3] has a subrange for each size, the first outermost.
      const counts = entry.children
        .filter((child) => child.tag === 'DW_TAG_subrange_type')
        .map((child) => {
          const count = child.attributes.get('DW_AT_count');
          const bound = child.attributes.get('DW_AT_upper_bound');
          return count !== undefined ? Number(count) : bound !== undefined ? Number(bound) + 1 : NaN;
        });
      if (!counts.length || counts.some((count) => !Number.isInteger(count))) return { kind: 'other', name: 'array' };
      return counts.reduceRight<ValueType>((of, count) => ({ kind: 'array', of, count }), typeAt(inner));
    }
    case 'DW_TAG_pointer_type':
    case 'DW_TAG_reference_type':
      return { kind: 'other', name: 'pointer' };
    default:
      return { kind: 'other', name: name || entry.tag.replace('DW_TAG_', '') };
  }
}

/**
 * Reads an expression as avr-objdump writes it, such as "DW_OP_reg24 (r24); DW_OP_piece: 1", or null if it has a
 * step the debugger doesn't do, such as DW_OP_GNU_entry_value (the value a parameter had when the function started).
 */
export function parseExpression(text: string, typeAt: (offset: number) => ValueType): DwarfOperation[] | null {
  const operations: DwarfOperation[] = [];
  for (const step of splitSteps(text)) {
    const operation = parseStep(step, typeAt);
    if (!operation) return null;
    operations.push(operation);
  }
  return operations;
}

/** The steps of an expression, split at the "; " between them, but not those inside a step's parentheses. */
function splitSteps(text: string): string[] {
  const steps: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (depth === 0 && text.startsWith('; ', i)) {
      steps.push(text.slice(start, i));
      start = i + 2;
    }
  }
  steps.push(text.slice(start));
  return steps.map((step) => step.trim()).filter(Boolean);
}

type Arithmetic = Extract<DwarfOperation, { op: 'arithmetic' }>['operator'];
const ARITHMETIC = new Set<string>(['plus', 'minus', 'mul', 'div', 'mod', 'and', 'or', 'xor', 'shl', 'shr', 'shra']);

function parseStep(step: string, typeAt: (offset: number) => ValueType): DwarfOperation | null {
  let match: RegExpExecArray | null;
  if ((match = /^DW_OP_regx: (\d+)/.exec(step) ?? /^DW_OP_reg(\d+) /.exec(step))) {
    return { op: 'register', register: Number(match[1]) };
  }
  if ((match = /^DW_OP_piece: (\d+)/.exec(step))) return { op: 'piece', size: Number(match[1]) };
  if ((match = /^DW_OP_bregx: (\d+) \(r\d+\) (-?\d+)/.exec(step) ?? /^DW_OP_breg(\d+) \(r\d+\): (-?\d+)/.exec(step))) {
    return { op: 'baseRegister', register: Number(match[1]), offset: Number(match[2]) };
  }
  if ((match = /^DW_OP_fbreg: (-?\d+)/.exec(step))) return { op: 'frameBase', offset: Number(match[1]) };
  if ((match = /^DW_OP_addr: ([0-9a-f]+)/.exec(step))) {
    // Below the data offset is program memory (PROGMEM), which the debugger doesn't read.
    const address = Number.parseInt(match[1], 16);
    return address >= AVR_DATA_OFFSET ? { op: 'address', address: address - AVR_DATA_OFFSET } : null;
  }
  if ((match = /^DW_OP_lit(\d+)$/.exec(step))) return { op: 'constant', value: Number(match[1]) };
  if ((match = /^DW_OP_const(?:[1248])?[us]: (-?\d+)/.exec(step))) return { op: 'constant', value: Number(match[1]) };
  if ((match = /^DW_OP_plus_uconst: (\d+)/.exec(step))) return { op: 'plusConstant', value: Number(match[1]) };
  if (step === 'DW_OP_stack_value') return { op: 'stackValue' };
  if ((match = /^DW_OP_GNU_convert <0x([0-9a-f]+)>/.exec(step))) {
    const offset = Number.parseInt(match[1], 16);
    // Offset 0 is the generic type, as wide as an address.
    return { op: 'convert', to: offset ? typeAt(offset) : { kind: 'int', size: 4, signed: false } };
  }
  if ((match = /^DW_OP_GNU_const_type: <0x([0-9a-f]+)>\s+\d+ byte block: ([0-9a-f ]+)/.exec(step))) {
    const type = typeAt(Number.parseInt(match[1], 16));
    const bytes = Uint8Array.from(match[2].trim().split(/\s+/), (byte) => Number.parseInt(byte, 16));
    const view = new DataView(bytes.buffer);
    if (type.kind === 'float') {
      return { op: 'constant', value: bytes.length === 8 ? view.getFloat64(0, true) : view.getFloat32(0, true), float: true };
    }
    const value = bytes.reduceRight((sum, byte) => sum * 256 + byte, 0);
    const signed = type.kind === 'int' && type.signed && value >= 2 ** (8 * bytes.length - 1);
    return { op: 'constant', value: signed ? value - 2 ** (8 * bytes.length) : value };
  }
  if ((match = /^DW_OP_(\w+)$/.exec(step))) {
    const name = match[1];
    if (ARITHMETIC.has(name)) return { op: 'arithmetic', operator: name as Arithmetic };
    if (name === 'neg' || name === 'not') return { op: 'unary', operator: name };
  }
  return null;
}

/** The code an entry covers, in words, if it says with low and high addresses (in DWARF 4, high can be a length). */
function codeRange(entry: Entry): { from: number; to: number } | null {
  const low = entry.attributes.get('DW_AT_low_pc');
  const high = entry.attributes.get('DW_AT_high_pc');
  if (low === undefined || high === undefined) return null;
  const from = Number(low);
  return words(from, Number(high) < from ? from + Number(high) : Number(high));
}

/** Code from byte `from` up to byte `to`, in words. */
function words(from: number, to: number): { from: number; to: number } {
  return { from: Math.floor(from / 2), to: Math.ceil(to / 2) };
}

/** A name without avr-objdump's note of where it's stored: "(indirect string, offset: 0x222): setup". */
function readName(value: string): string {
  return value.replace(/^\(indirect string, offset: 0x[0-9a-f]+\): /, '');
}

function reference(value: string): number {
  return Number.parseInt(/<0x([0-9a-f]+)>/.exec(value)?.[1] ?? '-1', 16);
}

function optionalReference(value: string | undefined): number | undefined {
  return value === undefined ? undefined : reference(value);
}
