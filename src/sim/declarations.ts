import { parser } from '@lezer/cpp';
import type { ValueType, VariableLocation } from '../../shared/compileApi';
import { sizeOf } from './values';

/** A global variable of the program, for the debugger's watch. */
export interface GlobalVariable {
  name: string;
  type: ValueType;
  /** Where the compiler put it; absent if it left it out, as it does with constants and variables nothing uses. */
  location?: VariableLocation;
}

type SyntaxNode = ReturnType<typeof parser.parse>['topNode'];

/** SDCC's words for where a variable goes, which C doesn't have. */
const SDCC_WORDS = /\b__(?:code|data|near|far|idata|xdata|pdata)\b|\b__at\s*\([^)]*\)/g;

/** Arduino's and C's names for whole numbers of a given size, besides those made of C's own words (unsigned long). */
const TYPE_NAMES: Record<string, ValueType> = {
  byte: { kind: 'int', size: 1, signed: false },
  uint8_t: { kind: 'int', size: 1, signed: false },
  int8_t: { kind: 'int', size: 1, signed: true },
  boolean: { kind: 'bool' },
  _Bool: { kind: 'bool' },
  word: { kind: 'int', size: 2, signed: false },
  uint16_t: { kind: 'int', size: 2, signed: false },
  int16_t: { kind: 'int', size: 2, signed: true },
  size_t: { kind: 'int', size: 2, signed: false },
  uint32_t: { kind: 'int', size: 4, signed: false },
  int32_t: { kind: 'int', size: 4, signed: true },
  uint64_t: { kind: 'int', size: 8, signed: false },
  int64_t: { kind: 'int', size: 8, signed: true },
};

/**
 * The program's global variables, with the types they're declared with, read with the editor's C++ parser, which
 * reads C too. Their sizes are the same on both families: an int is 2 bytes, a long 4, and a double is a float. Where
 * the compiler put each comes from `symbols`; one whose size there doesn't match its type gets an `other` type, and
 * an array declared without a size (`int notes[] = {…}`) gets the size the compiler gave it.
 */
export function globalVariables(program: string, symbols: Record<string, VariableLocation> = {}): GlobalVariable[] {
  // SDCC's own words (__code, __at(…)) aren't C, so they're blanked out, keeping the rest where it was.
  const source = program.replace(SDCC_WORDS, (word) => ' '.repeat(word.length));
  const inProgramMemory = [...program.matchAll(/\b__code\b/g)].map((match) => match.index);
  const tree = parser.parse(source);
  const globals: GlobalVariable[] = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== 'Declaration' || node.getChild('extern')) continue;
    // The configuration word is in program memory, and a declaration the parser can't read may not be one.
    const start = node.from;
    if (inProgramMemory.some((at) => at < node!.to && !source.slice(at, start).trim())) continue;
    let unreadable = false;
    tree.iterate({ from: node.from, to: node.to, enter: (part) => void (unreadable ||= part.type.isError) });
    if (unreadable) continue;
    const type = declaredType(node, source);
    for (let child = node.firstChild; child; child = child.nextSibling) {
      const declared = declarator(child, source);
      if (!declared) continue;
      const location = Object.hasOwn(symbols, declared.name) ? symbols[declared.name] : undefined;
      // A constant the compiler kept no memory for isn't a variable to watch.
      if (!location && node.getChild('const')) continue;
      const full = declared.pointer ? { kind: 'other' as const, name: 'pointer' } : arrayOf(type, declared.counts);
      globals.push({ name: declared.name, type: fitted(full, location?.size), ...(location && { location }) });
    }
  }
  return globals;
}

/** The type a declaration starts with: int, unsigned long, byte, Servo and so on. */
function declaredType(declaration: SyntaxNode, source: string): ValueType {
  const words: string[] = [];
  for (let child = declaration.firstChild; child; child = child.nextSibling) {
    if (child.name === 'TypeIdentifier') return TYPE_NAMES[source.slice(child.from, child.to)] ?? other(child, source);
    if (child.name === 'PrimitiveType' || child.name === 'TypeSize') words.push(source.slice(child.from, child.to));
    if (child.name === 'SizedTypeSpecifier') {
      for (let part = child.firstChild; part; part = part.nextSibling) words.push(source.slice(part.from, part.to));
    }
  }
  if (!words.length) return { kind: 'other', name: '?' };
  if (words.includes('bool') || words.includes('_Bool')) return { kind: 'bool' };
  if (words.includes('float') || words.includes('double')) return { kind: 'float', size: 4 };
  if (words.includes('char')) {
    if (words.includes('unsigned') || words.includes('signed')) return { kind: 'int', size: 1, signed: !words.includes('unsigned') };
    return { kind: 'char' };
  }
  const longs = words.filter((word) => word === 'long').length;
  const size = longs >= 2 ? 8 : longs === 1 ? 4 : 2;
  return { kind: 'int', size, signed: !words.includes('unsigned') };
}

/** The variable a declarator names, the sizes of its array dimensions, outermost first (NaN if not a number). */
function declarator(node: SyntaxNode, source: string): { name: string; counts: number[]; pointer: boolean } | null {
  switch (node.name) {
    case 'Identifier':
      return { name: source.slice(node.from, node.to), counts: [], pointer: false };
    case 'InitDeclarator':
      return node.firstChild && declarator(node.firstChild, source);
    case 'PointerDeclarator':
    case 'ReferenceDeclarator': {
      const inner = node.getChild('Identifier');
      return inner && { name: source.slice(inner.from, inner.to), counts: [], pointer: true };
    }
    case 'ArrayDeclarator': {
      const inner = node.firstChild && declarator(node.firstChild, source);
      if (!inner) return null;
      const size = node.getChild('Number');
      const count = size ? Number.parseInt(source.slice(size.from, size.to)) : NaN;
      return { ...inner, counts: [...inner.counts, count] };
    }
    default:
      return null;
  }
}

function arrayOf(type: ValueType, counts: readonly number[]): ValueType {
  return counts.reduceRight<ValueType>((of, count) => ({ kind: 'array', of, count }), type);
}

/** `type`, checked against the size the compiler gave the variable: an array's missing size is worked out from it. */
function fitted(type: ValueType, size: number | undefined): ValueType {
  if (size === undefined || type.kind === 'other') return type;
  if (type.kind === 'array' && Number.isNaN(type.count)) {
    const element = sizeOf(type.of);
    const count = size / element;
    return Number.isInteger(count) ? { ...type, count } : { kind: 'other', name: 'array' };
  }
  return sizeOf(type) === size ? type : { kind: 'other', name: '?' };
}

function other(node: SyntaxNode, source: string): ValueType {
  return { kind: 'other', name: source.slice(node.from, node.to) };
}
