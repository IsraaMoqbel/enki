import type { Diagnostic } from '../../shared/compileApi';
import type { ProgramFile } from '../../shared/programFiles';
import type { BoardModel } from '../sim/boards';
import { position } from './sketchCode';

// MicroPython on the Pico that makes two PWM outputs the RP2040 can't give their own frequencies, as the flowchart says
// on its blocks (picoProblems in src/flowchart/pythonCodegen.ts): pins of one PWM slice share its frequency (GP0 and
// GP1 are slice 0, GP2 and GP3 slice 1, and so on, with GP16 starting again at slice 0), and GPn and GPn+16 are one
// output. It's read from the code as typed, so it finds pins written as numbers or "GPn", or names for them, and
// frequencies written as numbers; a frequency worked out as the program runs (a tone's note) counts as its own.

/** How far a name can stand for another before the pin it stands for: `BUZZER = SPEAKER`. */
const MAX_NAMES = 5;

/** `text` with its comments blanked out, keeping each line where it was. Strings stay, as pins can be "GP8". */
function codeOnly(text: string): string {
  let out = '';
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') {
        out += text.slice(i, i + 2);
        i++;
        continue;
      }
      if (c === quote || c === '\n') quote = null;
      out += c;
    } else if (c === '#') {
      while (i < text.length && text[i] !== '\n') {
        out += ' ';
        i++;
      }
      if (i < text.length) out += '\n';
    } else {
      if (c === '"' || c === "'") quote = c;
      out += c;
    }
  }
  return out;
}

/** A pin or number word: `8`, `"GP8"`, `PIN`. */
const WORD = /(?:"\w+"|'\w+'|[\w.]+)/.source;

/** What names stand for at the top of a line: `BUZZER = 8`, `SERVO = const(9)`, `pin = Pin(8)`, `pin = "GP8"`. */
function namedValues(code: string): Map<string, string> {
  const values = new Map<string, string>();
  const assignment = new RegExp(`^[ \\t]*(\\w+)[ \\t]*=[ \\t]*(?:const|(?:machine\\.)?Pin)?[ \\t]*\\(?[ \\t]*(${WORD})`, 'gm');
  for (const [, name, value] of code.matchAll(assignment)) values.set(name, value);
  return values;
}

/** A number written in Python, or null if `word` isn't one. */
function number(word: string): number | null {
  return /^\d[\d_]*(?:\.\d*)?$/.test(word) ? Number(word.replace(/_/g, '')) : null;
}

/** The PWM outputs the code makes, each with where, its pin's GPIO number, and the frequencies it's set to. */
interface PwmOutput {
  name: string;
  file: string | undefined;
  index: number;
  code: string;
  pin: string;
  gpio: number;
  /** Each frequency it's set to, or null for one worked out as the program runs. */
  frequencies: (number | null)[];
}

/**
 * Warnings at each PWM output in a MicroPython program (`source`, and the user's own `files`) that shares a PWM slice
 * with another of a frequency it can't share, or is the same output as another, on the Pico.
 */
export function pwmClashes(source: string, files: readonly ProgramFile[], board: BoardModel): Diagnostic[] {
  if (board.language !== 'python') return [];
  const sources = [{ file: undefined, text: source }, ...files.map(({ name, text }) => ({ file: name, text }))];
  const codes = sources.map(({ file, text }) => ({ file, code: codeOnly(text) }));
  const all = codes.map(({ code }) => code).join('\n');
  const values = namedValues(all);
  const resolve = (word: string) => {
    for (let i = 0; i < MAX_NAMES && values.has(word); i++) word = values.get(word)!;
    return word;
  };
  const pinOf = (word: string) => {
    const value = resolve(word).replace(/^["']|["']$/g, '');
    return board.pins.find((pin) => pin.code === value || pin.name === value);
  };
  const frequency = (word: string) => number(resolve(word));

  const made = new RegExp(`\\b(\\w+)\\s*=\\s*(?:machine\\.)?PWM\\s*\\(\\s*(?:(?:machine\\.)?Pin\\s*\\(\\s*)?(${WORD})([^\\n]*)`, 'g');
  const outputs: PwmOutput[] = codes.flatMap(({ file, code }) =>
    [...code.matchAll(made)].flatMap(([, name, word, rest]) => {
      const pin = pinOf(word);
      if (!pin) return [];
      const given = /\bfreq\s*=\s*([\w.]+)/.exec(rest);
      return [{ name, file, index: 0, code, pin: pin.name, gpio: Number(pin.code), frequencies: given ? [frequency(given[1])] : [] }];
    }),
  );
  // Where each was made, for the warning.
  for (const output of outputs) {
    output.index = output.code.search(new RegExp(`\\b${output.name}\\s*=\\s*(?:machine\\.)?PWM\\b`));
    const set = new RegExp(`\\b${output.name}\\s*\\.\\s*freq\\s*\\(\\s*([^)\\s][^)]*?)\\s*\\)`, 'g');
    for (const [, value] of all.matchAll(set)) output.frequencies.push(frequency(value));
  }

  const slice = (output: PwmOutput) => (output.gpio >> 1) & 7;
  const channel = (output: PwmOutput) => output.gpio & 1;
  /** Whether two outputs of one slice can run at once: only at one frequency, the same, that both are set to. */
  const share = (a: PwmOutput, b: PwmOutput) => {
    const [only, ...more] = new Set([...a.frequencies, ...b.frequencies]);
    return only !== null && !more.length;
  };
  const slicePins = (output: PwmOutput) =>
    board.pins.filter((pin) => ((Number(pin.code) >> 1) & 7) === slice(output)).map((pin) => pin.name);
  const warnings: Diagnostic[] = [];
  for (const output of outputs) {
    const other = outputs.find(
      (o) => o !== output && slice(o) === slice(output) && (channel(o) === channel(output) || !share(o, output)),
    );
    if (!other) continue;
    const message =
      channel(other) === channel(output)
        ? `On the Pico, ${output.pin} and ${other.pin} are one PWM output, so ${output.name} and ${other.name} can’t ` +
          `both use it. Move one of them to another pin.`
        : `On the Pico, ${output.pin} and ${other.pin} share a PWM slice, which has one frequency, so ${output.name} ` +
          `and ${other.name} can’t have their own. Move one of them off ${listed(slicePins(output))}.`;
    warnings.push({ ...(output.file && { file: output.file }), ...position(output.code, output.index), severity: 'warning', message });
  }
  return warnings;
}

/** "GP8 and GP9", "GP10, GP11, GP26 and GP27". */
function listed(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
