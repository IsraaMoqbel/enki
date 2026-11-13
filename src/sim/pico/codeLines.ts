import { pythonLanguage } from '@codemirror/lang-python';
import type { ProgramFile } from '../../../shared/programFiles';
import type { CodeDebugInfo } from '../codeDebugger';
import { PYTHON_FILE_LINES } from './debugPort';

/** Statements MicroPython compiles to no code of their own, so it never reports their lines. */
const NO_CODE = new Set(['PassStatement', 'ScopeStatement']);

/**
 * The lines of a MicroPython program that run code, which a breakpoint can pause at: where each statement starts, and
 * each `elif` and `except`. Not comments, blank lines, the rest of a statement over several lines, `else:`,
 * `finally:`, `pass` or `global`.
 */
export function pythonCodeLines(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
  const lineAt = (position: number) => {
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= position) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
  const lines = new Set<number>();
  pythonLanguage.parser.parse(source).iterate({
    enter({ name, from }) {
      const statement = /(Statement|Definition)$/.test(name) && !NO_CODE.has(name);
      if (statement || name === 'elif' || name === 'except') lines.add(lineAt(from));
    },
  });
  return [...lines].sort((a, b) => a - b);
}

/**
 * What the debugger needs to step through MicroPython typed for the Pico: main.py (`source`) and the user's own
 * `files`, numbered as boot.py lists them (pythonProgramHex), whose lines the program reports by number, plus
 * PYTHON_FILE_LINES times the file's number.
 */
export function pythonDebugInfo(source: string, files: readonly ProgramFile[] = []): CodeDebugInfo {
  const all = [{ name: undefined, text: source }, ...files];
  return {
    lines: all.flatMap(({ name, text }, number) =>
      text.split('\n').map((_, index) => ({
        address: number * PYTHON_FILE_LINES + index + 1,
        line: index + 1,
        ...(name && { file: name }),
      })),
    ),
    stopLines: all.flatMap(({ name, text }) => pythonCodeLines(text).map((line) => ({ line, ...(name && { file: name }) }))),
    python: source,
    pythonFiles: files,
  };
}
