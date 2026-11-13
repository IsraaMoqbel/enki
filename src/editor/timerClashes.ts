import type { Diagnostic } from '../../shared/compileApi';
import type { ProgramFile } from '../../shared/programFiles';
import type { BoardModel, TakenTimer } from '../sim/boards';

// A sketch's analogWrite on a pin whose timer tone() or the Servo library takes, which then doesn't dim, as the
// flowchart says on a brightness block (timerProblems in src/flowchart/validate.ts). It's read from the code as typed,
// so it finds pins written as numbers, or as names #defined or declared as numbers; the rest it can't tell.

/** How far a name can stand for another before the number it stands for: `#define LED RED_PIN`. */
const MAX_NAMES = 5;

/** `text` with its comments, strings and characters blanked out, keeping each line where it was. */
function codeOnly(text: string): string {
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
function namedValues(code: string): Map<string, string> {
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
function resolve(word: string, values: ReadonlyMap<string, string>): string {
  for (let i = 0; i < MAX_NAMES && values.has(word); i++) word = values.get(word)!;
  return word;
}

/** Where `index` is in `text`, as compilers count: lines and columns from 1. */
function position(text: string, index: number): { line: number; column: number } {
  const before = text.slice(0, index);
  return { line: before.split('\n').length, column: index - before.lastIndexOf('\n') };
}

/**
 * Warnings at each analogWrite in a sketch (`source`, and the user's own `files`) on a pin whose timer the sketch's
 * tone() takes, or the Servo library once it attaches a servo, on an Arduino board (BoardModel.timers).
 */
export function timerClashes(source: string, files: readonly ProgramFile[], board: BoardModel): Diagnostic[] {
  if (board.language !== 'arduino' || !board.timers) return [];
  const sources = [{ file: undefined, text: source }, ...files.map(({ name, text }) => ({ file: name, text }))];
  const codes = sources.map(({ file, text }) => ({ file, code: codeOnly(text) }));
  const all = codes.map(({ code }) => code).join('\n');
  const servos = [...all.matchAll(/\bServo\s+(\w+)/g)].map(([, name]) => name);
  const attached = servos.some((name) => new RegExp(`\\b${name}\\s*(?:\\[[^\\]]*\\])?\\s*\\.\\s*attach\\s*\\(`).test(all));
  const takers: { timer: TakenTimer; by: string; when: string }[] = [];
  if (/\btone\s*\(/.test(all)) takers.push({ timer: board.timers.tone, by: 'tone()', when: 'while a tone plays' });
  if (attached && board.timers.servo) {
    takers.push({ timer: board.timers.servo, by: 'the Servo library', when: 'once a servo is attached' });
  }
  if (!takers.length) return [];
  const values = namedValues(all);
  const name = board.name.replace(' (bare chip)', '');
  return codes.flatMap(({ file, code }) =>
    [...code.matchAll(/\banalogWrite\s*\(\s*(\w+)\s*,/g)].flatMap((match) => {
      const pin = board.pins.find((info) => info.code === resolve(match[1], values));
      const taker = pin && takers.find(({ timer }) => timer.pins.includes(pin.name));
      if (!pin || !taker) return [];
      const shown = pin.code === pin.name ? pin.name : `${pin.code} (${pin.name})`;
      const message =
        `On the ${name}, ${taker.by} and analogWrite on pin ${shown} both need timer ${taker.timer.timer}, so the pin ` +
        `doesn’t dim ${taker.when}. Use another ~ pin.`;
      return [{ ...(file && { file }), ...position(code, match.index), severity: 'warning' as const, message }];
    }),
  );
}
