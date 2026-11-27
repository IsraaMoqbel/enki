import type { Diagnostic } from '../../shared/compileApi';
import type { ProgramFile } from '../../shared/programFiles';
import type { BoardModel, TakenTimer } from '../sim/boards';
import { codeOnly, namedValues, position, resolve } from './sketchCode';

// A sketch's analogWrite on a pin whose timer tone() or the Servo library takes, which then doesn't dim, as the
// flowchart says on a brightness block (timerProblems in src/flowchart/validate.ts). It's read from the code as typed,
// so it finds pins written as numbers, or as names #defined or declared as numbers; the rest it can't tell.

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
