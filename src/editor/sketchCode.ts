import type { ProgramFile } from '../../shared/programFiles';
import type { BoardModel, SoftwarePort } from '../sim/boards';

// Reading a sketch as typed, for what the compiler can't say: which pins it uses for what. It finds pins written as
// numbers, or as names #defined or declared as numbers; the rest it can't tell.

/** How far a name can stand for another before the number it stands for: `#define LED RED_PIN`. */
const MAX_NAMES = 5;

/** `text` with its comments, strings and characters blanked out, keeping each line where it was. */
export function codeOnly(text: string): string {
  let out = '';
  let i = 0;
  const blank = (end: number) => {
    out += text.slice(i, end).replace(/[^\n]/g, ' ');
    i = end;
  };
  while (i < text.length) {
    const two = text.slice(i, i + 2);
    if (two === '//') {
      const end = text.indexOf('\n', i);
      blank(end < 0 ? text.length : end);
    } else if (two === '/*') {
      const end = text.indexOf('*/', i + 2);
      blank(end < 0 ? text.length : end + 2);
    } else if (text[i] === '"' || text[i] === "'") {
      let end = i + 1;
      while (end < text.length && text[end] !== text[i] && text[end] !== '\n') end += text[end] === '\\' ? 2 : 1;
      blank(Math.min(end + 1, text.length));
    } else {
      out += text[i++];
    }
  }
  return out;
}

/** What names in the code stand for, where it's a number or another name: `#define LED 9`, `const int led = 9;`. */
export function namedValues(code: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const [, name, value] of code.matchAll(/^[ \t]*#[ \t]*define[ \t]+(\w+)[ \t]+(\w+)[ \t]*$/gm)) {
    values.set(name, value);
  }
  const type = /(?:(?:const|constexpr|static|volatile|unsigned|signed)\s+)*(?:int|byte|uint8_t|int8_t|uint16_t|int16_t|short|long|char|pin_size_t)/;
  const declaration = new RegExp(`\\b${type.source}\\s+(\\w+)\\s*=\\s*(\\w+)\\s*;`, 'g');
  for (const [, name, value] of code.matchAll(declaration)) values.set(name, value);
  return values;
}

/** The number, or pin name, that `word` stands for, through the names it goes through. */
export function resolve(word: string, values: ReadonlyMap<string, string>): string {
  for (let i = 0; i < MAX_NAMES && values.has(word); i++) word = values.get(word)!;
  return word;
}

/** Where `index` is in `text`, as compilers count: lines and columns from 1. */
export function position(text: string, index: number): { line: number; column: number } {
  const before = text.slice(0, index);
  return { line: before.split('\n').length, column: index - before.lastIndexOf('\n') };
}

/**
 * The SoftwareSerial ports a sketch (`source`, and the user's own `files`) declares on an Arduino board, for the serial
 * monitor: `SoftwareSerial name(rx, tx)`, with braces or `= SoftwareSerial(rx, tx)` too, whose pins are numbers or
 * names for them. A port whose pins it can't tell, or that aren't the board's digital pins, is left out.
 */
export function softwarePorts(source: string, files: readonly ProgramFile[], board: BoardModel): SoftwarePort[] {
  return declaredPorts(source, files, board).map(({ port }) => port);
}

/** The ports softwarePorts finds, each with where it's declared: its file (none for the sketch) and its code. */
export function declaredPorts(source: string, files: readonly ProgramFile[], board: BoardModel) {
  if (board.language !== 'arduino') return [];
  const sources = [{ file: undefined, text: source }, ...files.map(({ name, text }) => ({ file: name, text }))];
  const codes = sources.map(({ file, text }) => ({ file, code: codeOnly(text) }));
  const values = namedValues(codes.map(({ code }) => code).join('\n'));
  const pin = (word: string) => board.pins.find((info) => info.digital && info.code === resolve(word, values))?.name;
  const declared = /\bSoftwareSerial\s+(\w+)\s*(?:\(|\{|=\s*SoftwareSerial\s*\()\s*(\w+)\s*,\s*(\w+)/g;
  const ports: { port: SoftwarePort; file: string | undefined; code: string; index: number }[] = [];
  for (const { file, code } of codes) {
    for (const { 1: name, 2: rxWord, 3: txWord, index } of code.matchAll(declared)) {
      const rx = pin(rxWord);
      const tx = pin(txWord);
      if (rx && tx && rx !== tx && !ports.some(({ port }) => port.name === name)) {
        ports.push({ port: { name, tx, rx }, file, code, index });
      }
    }
  }
  return ports;
}
