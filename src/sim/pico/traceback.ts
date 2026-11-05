import type { Diagnostic } from '../../../shared/compileApi';

const TRACEBACK = 'Traceback (most recent call last):\n';
const FRAME = /^ {2}File "([^"]+)", line (\d+)/;

/**
 * An error MicroPython reports in the program, at `line` of main.py or of one of the user's modules beside it
 * (`file`); with each line of main.py the traceback passes through.
 */
export interface ProgramError extends Diagnostic {
  /** The traceback's lines in main.py, outermost first. */
  lines: number[];
}

/**
 * The error in the program, from what MicroPython has printed: the last traceback with a frame in main.py or in one of
 * the user's `modules` (by file name), at the innermost such frame, with the error it ends with ("NameError: name 'y'
 * isn't defined"). A syntax error's traceback has only its file's line. Tracebacks of code typed at the REPL count only
 * where they go into the program's functions. Null if there's none, or the last one hasn't arrived whole. `output` has
 * its lines ending in \n alone.
 */
export function programError(output: string, modules: readonly string[] = []): ProgramError | null {
  let found: ProgramError | null = null;
  for (let start = output.indexOf(TRACEBACK); start >= 0; start = output.indexOf(TRACEBACK, start + 1)) {
    const lines: number[] = [];
    let innermost: { file: string; line: number } | null = null;
    let at = start + TRACEBACK.length;
    for (;;) {
      const end = output.indexOf('\n', at);
      if (end < 0) return found;
      const text = output.slice(at, end);
      at = end + 1;
      const frame = FRAME.exec(text);
      if (frame) {
        const [, file, line] = frame;
        if (file === 'main.py') lines.push(Number(line));
        if (file === 'main.py' || modules.includes(file)) innermost = { file, line: Number(line) };
        continue;
      }
      if (innermost) {
        const { file, line } = innermost;
        found = { ...(file !== 'main.py' && { file }), line, lines, column: 1, severity: 'error', message: text };
      }
      break;
    }
  }
  return found;
}
