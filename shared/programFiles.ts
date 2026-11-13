// Files of the user's own beside a program (roadmap week 48): headers and C++ beside an Arduino sketch, C and headers
// beside a PIC program, modules beside main.py on the Pico. The compile server writes them beside the program it
// compiles, and the app beside main.py in the Pico's file system, so both check their names by these rules.

/** What a program is written in: an Arduino sketch, C for a PIC, or MicroPython on the Pico. */
export type ProgramLanguage = 'arduino' | 'c' | 'python';

/** A file of the user's own beside the program. */
export interface ProgramFile {
  name: string;
  text: string;
}

/** The program's own file, by the name the compiler or MicroPython gives it, which its messages use. */
export const MAIN_FILE: Record<ProgramLanguage, string> = { arduino: 'sketch.ino', c: 'sketch.c', python: 'main.py' };

/** What the files beside each can end in. */
export const FILE_EXTENSIONS: Record<ProgramLanguage, readonly string[]> = {
  arduino: ['.h', '.cpp'],
  c: ['.c', '.h'],
  python: ['.py'],
};

/** The most files a program can have beside it. */
export const MAX_FILES = 16;
const MAX_NAME_LENGTH = 40;

/**
 * Modules a file on the Pico can't be named after: Enki's own beside main.py (boot.py, lcd.py, the LCD's driver, and
 * _enki_debug.py, the debugger's), and MicroPython's, built in or frozen into the RPI_PICO release, which
 * help('modules') lists. A built-in one is found before a file of the same name, and a file would hide a frozen one
 * from Enki's code that imports it.
 */
const PICO_MODULES = new Set([
  'main', 'boot', 'lcd', '_enki_debug',
  '__main__', '_asyncio', '_boot', '_boot_fat', '_onewire', '_rp2', '_thread', 'array', 'asyncio', 'binascii',
  'builtins', 'cmath', 'collections', 'cryptolib', 'deflate', 'dht', 'ds18x20', 'errno', 'framebuf', 'gc', 'hashlib',
  'heapq', 'io', 'json', 'machine', 'math', 'micropython', 'neopixel', 'onewire', 'os', 'platform', 'random', 're',
  'rp2', 'select', 'struct', 'sys', 'time', 'uasyncio', 'uctypes', 'vfs',
]);

/** Python's keywords: `import while` doesn't parse, so a module can't be called one. */
const PYTHON_KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif',
  'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or',
  'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);

/**
 * What's wrong with `name` for a file beside a program in `language`, or null if nothing is. `others` are the names of
 * the program's other files; two can't differ only in capitals, as they'd be the same file on Windows and macOS.
 */
export function fileNameProblem(name: string, language: ProgramLanguage, others: readonly string[] = []): string | null {
  const extensions = FILE_EXTENSIONS[language];
  const example = `helpers${extensions[0]}`;
  if (!name) return `Give the file a name, such as ${example}.`;
  const dot = name.lastIndexOf('.');
  const base = dot < 0 ? name : name.slice(0, dot);
  const extension = dot < 0 ? '' : name.slice(dot);
  if (!extensions.includes(extension)) return `${name} needs to end in ${listed(extensions)}.`;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(base)) {
    return `A file’s name is letters, digits and _, not starting with a digit, then its ending, as in ${example}.`;
  }
  if (name.length > MAX_NAME_LENGTH) return `A file’s name can be up to ${MAX_NAME_LENGTH} characters long.`;
  if (name.toLowerCase() === MAIN_FILE[language].toLowerCase()) return `${MAIN_FILE[language]} is the program’s own file.`;
  if (language === 'python' && PICO_MODULES.has(base)) return `MicroPython or Enki has a module called ${base}. Choose another name.`;
  if (language === 'python' && PYTHON_KEYWORDS.has(base)) return `${base} is a Python word, so a module can’t be called that.`;
  const lower = name.toLowerCase();
  if (others.some((other) => other.toLowerCase() === lower)) return `There’s already a file called ${name}.`;
  return null;
}

/** What's wrong with `files` beside a program in `language`, or null if nothing is: their number, or a name. */
export function programFilesProblem(files: readonly ProgramFile[], language: ProgramLanguage): string | null {
  if (files.length > MAX_FILES) return `A program can have up to ${MAX_FILES} files beside it.`;
  for (const [index, file] of files.entries()) {
    const problem = fileNameProblem(file.name, language, files.slice(0, index).map((other) => other.name));
    if (problem) return problem;
  }
  return null;
}

/** "a or b", "a, b or c". */
function listed(items: readonly string[]): string {
  return items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`;
}
