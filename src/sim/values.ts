import type { DwarfOperation, Located, ValueType } from '../../shared/compileApi';

/** How many array elements a value shows before "…". */
const ELEMENTS_SHOWN = 8;

/** How many bytes a value of `type` takes, or NaN for one the debugger doesn't read. */
export function sizeOf(type: ValueType): number {
  switch (type.kind) {
    case 'int':
    case 'float':
      return type.size;
    case 'char':
    case 'bool':
      return 1;
    case 'array':
      return type.count * sizeOf(type.of);
    case 'other':
      return NaN;
  }
}

/** A value read from memory, as the watch shows it, or null for a type the debugger doesn't read. */
export function formatBytes(type: ValueType, bytes: Uint8Array): string | null {
  if (bytes.length < sizeOf(type)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (type.kind) {
    case 'int': {
      if (type.size === 8) return String(type.signed ? view.getBigInt64(0, true) : view.getBigUint64(0, true));
      const value = bytes.subarray(0, type.size).reduceRight((sum, byte) => sum * 256 + byte, 0);
      return String(wrap(value, type.size, type.signed));
    }
    case 'char':
      return formatChar(bytes[0]);
    case 'bool':
      return String(bytes[0] !== 0);
    case 'float':
      return formatFloat(type.size === 8 ? view.getFloat64(0, true) : view.getFloat32(0, true));
    case 'array':
      return formatArray(type, bytes);
    case 'other':
      return null;
  }
}

/** A value an expression worked out, as the watch shows it as `type`. */
export function formatNumber(type: ValueType, value: number, float: boolean): string | null {
  switch (type.kind) {
    case 'int':
      return String(wrap(Math.trunc(value), type.size, type.signed));
    case 'char':
      return formatChar(wrap(Math.trunc(value), 1, false));
    case 'bool':
      return String(value !== 0);
    case 'float':
      return formatFloat(float || type.size === 8 ? value : Math.fround(value));
    default:
      return null;
  }
}

/** A char array shows as text, up to its first 0; other arrays as their first elements in braces. */
function formatArray(type: Extract<ValueType, { kind: 'array' }>, bytes: Uint8Array): string | null {
  if (type.of.kind === 'char') {
    const end = bytes.indexOf(0);
    const text = [...bytes.subarray(0, end < 0 ? type.count : end)].map(charText).join('');
    return `"${text}"`;
  }
  const size = sizeOf(type.of);
  if (Number.isNaN(size)) return null;
  const shown = Array.from({ length: Math.min(type.count, ELEMENTS_SHOWN) }, (_, index) =>
    formatBytes(type.of, bytes.subarray(index * size, (index + 1) * size)),
  );
  if (shown.includes(null)) return null;
  return `{${shown.join(', ')}${type.count > ELEMENTS_SHOWN ? ', …' : ''}}`;
}

function formatChar(byte: number): string {
  return byte >= 32 && byte < 127 ? `'${byte === 39 ? "\\'" : String.fromCharCode(byte)}'` : String(byte);
}

function charText(byte: number): string {
  if (byte === 34) return '\\"';
  if (byte === 92) return '\\\\';
  if (byte === 10) return '\\n';
  return byte >= 32 && byte < 127 ? String.fromCharCode(byte) : `\\x${byte.toString(16).padStart(2, '0')}`;
}

/** Floats print with float noise (0.1 shows as 0.10000000149); 6 significant digits is what they hold. */
function formatFloat(value: number): string {
  if (Number.isNaN(value)) return 'nan';
  if (!Number.isFinite(value)) return value > 0 ? 'inf' : '-inf';
  return String(Number(value.toPrecision(6)));
}

/** `value` cut to `size` bytes, as a signed or unsigned number. */
function wrap(value: number, size: number, signed: boolean): number {
  const range = 2 ** (8 * size);
  const unsigned = ((value % range) + range) % range;
  return signed && unsigned >= range / 2 ? unsigned - range : unsigned;
}

/** Where an AVR keeps what an expression reads: its registers r0–r31 are data memory 0–31, and SP is at 0x5D. */
export interface AvrMemory {
  read(address: number, length: number): Uint8Array;
}

const AVR_SP = 0x5d;
/** The register the compiler calls SP. */
const SP_REGISTER = 32;

/** What an expression found: the value's bytes, or a value worked out. */
export type Evaluated = { bytes: Uint8Array } | { value: number; float: boolean };

/**
 * Works out where a value of `size` bytes is from a DWARF expression, on an AVR, and reads it. `frameBase` is the
 * function's (for DW_OP_fbreg). Null if a piece of it isn't anywhere, as when the compiler has dropped it.
 */
export function evaluate(
  expression: readonly DwarfOperation[],
  size: number,
  memory: AvrMemory,
  frameBase: () => number | null,
): Evaluated | null {
  const stack: { value: number; float: boolean }[] = [];
  const pieces: number[] = [];
  let location: { register: number } | { value: number; float: boolean } | null = null;
  // A base register holds an address or a number: two bytes, as an AVR's pointers are.
  const registerWord = (register: number) => {
    const [low, high] = memory.read(register === SP_REGISTER ? AVR_SP : register, 2);
    return low | (high << 8);
  };
  const pop = () => stack.pop() ?? { value: NaN, float: false };

  for (const operation of expression) {
    switch (operation.op) {
      case 'register':
        location = { register: operation.register };
        break;
      case 'piece': {
        const bytes = locationBytes(location, stack.pop(), operation.size, memory);
        if (!bytes) return null;
        pieces.push(...bytes);
        location = null;
        stack.length = 0;
        break;
      }
      case 'baseRegister':
        stack.push({ value: registerWord(operation.register) + operation.offset, float: false });
        break;
      case 'frameBase': {
        const base = frameBase();
        if (base === null) return null;
        stack.push({ value: base + operation.offset, float: false });
        break;
      }
      case 'address':
        stack.push({ value: operation.address, float: false });
        break;
      case 'constant':
        stack.push({ value: operation.value, float: operation.float ?? false });
        break;
      case 'plusConstant': {
        const top = pop();
        stack.push({ value: top.value + operation.value, float: top.float });
        break;
      }
      case 'convert':
        stack.push(convert(pop(), operation.to));
        break;
      case 'stackValue':
        location = pop();
        break;
      case 'unary': {
        const top = pop();
        stack.push({ value: operation.operator === 'neg' ? -top.value : ~top.value, float: top.float });
        break;
      }
      case 'arithmetic': {
        const [b, a] = [pop(), pop()];
        stack.push(arithmetic(operation.operator, a, b));
        break;
      }
    }
  }
  if (pieces.length) return { bytes: Uint8Array.from(pieces) };
  if (location && 'register' in location) return { bytes: memory.read(location.register, size) };
  if (location) return Number.isNaN(location.value) ? null : location;
  // What's left on the stack is the value's address.
  const address = stack.pop();
  return address && !Number.isNaN(address.value) ? { bytes: memory.read(address.value & 0xffff, size) } : null;
}

/** The bytes a piece takes from where the expression has got to: a register, a value, or an address on the stack. */
function locationBytes(
  location: { register: number } | { value: number; float: boolean } | null,
  address: { value: number } | undefined,
  size: number,
  memory: AvrMemory,
): number[] | null {
  if (location && 'register' in location) return [...memory.read(location.register, size)];
  if (location) {
    const bytes = new Uint8Array(8);
    const view = new DataView(bytes.buffer);
    if (location.float) view.setFloat32(0, location.value, true);
    else view.setBigInt64(0, BigInt(Math.trunc(location.value)), true);
    return [...bytes.subarray(0, size)];
  }
  return address && !Number.isNaN(address.value) ? [...memory.read(address.value & 0xffff, size)] : null;
}

function convert(top: { value: number; float: boolean }, to: ValueType): { value: number; float: boolean } {
  if (to.kind === 'float') return { value: to.size === 8 ? top.value : Math.fround(top.value), float: true };
  if (to.kind === 'int') return { value: wrap(Math.trunc(top.value), to.size, to.signed), float: false };
  if (to.kind === 'char') return { value: wrap(Math.trunc(top.value), 1, true), float: false };
  if (to.kind === 'bool') return { value: top.value ? 1 : 0, float: false };
  return top;
}

function arithmetic(
  operator: Extract<DwarfOperation, { op: 'arithmetic' }>['operator'],
  a: { value: number; float: boolean },
  b: { value: number; float: boolean },
): { value: number; float: boolean } {
  const float = a.float || b.float;
  const [x, y] = [a.value, b.value];
  const result = (() => {
    switch (operator) {
      case 'plus':
        return x + y;
      case 'minus':
        return x - y;
      case 'mul':
        return x * y;
      case 'div':
        return float ? x / y : Math.trunc(x / y);
      case 'mod':
        return x % y;
      case 'and':
        return x & y;
      case 'or':
        return x | y;
      case 'xor':
        return x ^ y;
      case 'shl':
        return x << y;
      case 'shr':
        return x >>> y;
      case 'shra':
        return x >> y;
    }
  })();
  return { value: float ? Math.fround(result) : result, float };
}

/** The address an expression works out, such as a function's frame base (SP plus 2), or null. */
export function evaluateAddress(expression: readonly DwarfOperation[], memory: AvrMemory): number | null {
  const found = evaluate([...expression, { op: 'stackValue' }], 2, memory, () => null);
  return found && 'value' in found ? found.value : null;
}

/** The expression that applies at `address`, of those over parts of the code. */
export function locatedAt(located: readonly Located[], address: number): Located | undefined {
  return located.find(({ from, to }) => address >= from && address < to);
}
