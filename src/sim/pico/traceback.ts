import type { Diagnostic } from '../../../shared/compileApi';

const TRACEBACK = 'Traceback (most recent call last):\n';
const FRAME = /^ {2}File "([^"]+)", line (\d+)/;

/** An error MicroPython reports in main.py, at `line`; with each line of main.py the traceback passes through. */
export interface ProgramError extends Diagnostic {
  /** The traceback's lines in main.py, outermost first, so the last is `line`. */
  lines: number[];
}

/**
 * The error in the program, from what MicroPython has printed: the last traceback with a frame in main.py, at the
 * innermost such frame, with the error it ends with ("NameError: name 'y' isn't defined"). A syntax error's traceback
 * has only main.py's line. Tracebacks of code typed at the REPL count only where they go into main.py's functions.
 * Null if there's none, or the last one hasn't arrived whole. `output` has its lines ending in \n alone.
 */
export function programError(output: string): ProgramError | null {
  let found: ProgramError | null = null;
  for (let start = output.indexOf(TRACEBACK); start >= 0; start = output.indexOf(TRACEBACK, start + 1)) {
    const lines: number[] = [];
    let at = start + TRACEBACK.length;
    for (;;) {
      const end = output.indexOf('\n', at);
      if (end < 0) return found;
      const text = output.slice(at, end);
      at = end + 1;
      const frame = FRAME.exec(text);
      if (frame) {
        if (frame[1] === 'main.py') lines.push(Number(frame[2]));
        continue;
      }
      if (lines.length) found = { line: lines.at(-1)!, lines, column: 1, severity: 'error', message: text };
      break;
    }
  }
  return found;
}
