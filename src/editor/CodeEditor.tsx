import { cpp } from '@codemirror/lang-cpp';
import { python } from '@codemirror/lang-python';
import { lintGutter, setDiagnostics, type Diagnostic as LintDiagnostic } from '@codemirror/lint';
import { RangeSet, StateEffect, StateField, type EditorState, type Text } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { Decoration, EditorView, GutterMarker, gutter, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import type { Diagnostic } from '../../shared/compileApi';

/** Where the program is in this code while it runs. */
export interface RunningLine {
  /** The line running, or paused before; null until the program reaches one. */
  line: number | null;
  paused: boolean;
}

/** What the app can do to the editor's text, which the editor owns. */
export interface CodeEditorHandle {
  /** Adds the lines not there yet after the #include lines at the top, as one change Undo takes back. */
  addIncludes(lines: readonly string[]): void;
  /** Puts the cursor at the start of `line`, in the middle of the editor and in sight. */
  showLine(line: number): void;
}

interface Props {
  handle?: Ref<CodeEditorHandle>;
  /** Text when the editor first opens. Later changes to it are ignored; the editor owns its text. */
  initialValue: string;
  onChange: (value: string) => void;
  diagnostics: Diagnostic[];
  /** Lines with a breakpoint when the editor first opens. Later changes to it are ignored, as with the text. */
  initialBreakpoints: readonly number[];
  /** Called with the lines that have a breakpoint each time they change: one is set or cleared, or edits move them. */
  onBreakpoints: (lines: number[]) => void;
  /** Present while the program running is this code. */
  running: RunningLine | null;
  /** What the code is written in: C or C++ (Arduino sketches, PIC programs), or MicroPython on the Pico. */
  language?: 'cpp' | 'python';
  /** Whether lines can have breakpoints: not in the user's own files beside the program, which aren't stepped through. */
  canPause?: boolean;
}

export function CodeEditor({
  handle,
  initialValue,
  onChange,
  diagnostics,
  initialBreakpoints,
  onBreakpoints,
  running,
  language = 'cpp',
  canPause = true,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const callbacks = useRef({ onChange, onBreakpoints });

  useEffect(() => {
    callbacks.current = { onChange, onBreakpoints };
  });

  useImperativeHandle(
    handle,
    () => ({
      addIncludes(lines) {
        const editor = view.current;
        if (!editor) return;
        const doc = editor.state.doc;
        const there = new Set(doc.toString().split('\n').map((line) => line.trim()));
        const missing = lines.filter((line) => !there.has(line));
        if (!missing.length) return;
        const at = includeSpot(doc);
        // A file whose last line is an #include, with no newline after it.
        const insert = at === doc.length && doc.length > 0 && !doc.sliceString(at - 1).endsWith('\n')
          ? `\n${missing.join('\n')}`
          : `${missing.join('\n')}\n`;
        const end = at + insert.length - (insert.endsWith('\n') ? 1 : 0);
        editor.dispatch({ changes: { from: at, insert }, selection: { anchor: end }, scrollIntoView: true, userEvent: 'input' });
        editor.focus();
      },
      showLine(line) {
        const editor = view.current;
        if (!editor) return;
        const doc = editor.state.doc;
        const at = doc.line(Math.min(Math.max(line, 1), doc.lines)).from;
        editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
        host.current?.scrollIntoView({ block: 'nearest' });
        editor.contentDOM.focus({ preventScroll: true });
      },
    }),
    [],
  );

  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    let reported = initialBreakpoints.join();
    const editor = new EditorView({
      parent: host.current!,
      doc: initialValue,
      extensions: [
        breakpointField.init((state) => breakpointsAt(state.doc, initialBreakpoints)),
        canPause ? breakpointGutter : [],
        runningField,
        runningLine,
        canPause ? keymap.of([{ key: 'F9', run: (target) => toggleBreakpoint(target, target.state.selection.main.head) }]) : [],
        basicSetup,
        language === 'python' ? python() : cpp(),
        lintGutter(),
        dark ? oneDark : [],
        debugTheme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) callbacks.current.onChange(update.state.doc.toString());
          if (update.startState.field(breakpointField) === update.state.field(breakpointField)) return;
          const lines = breakpointLines(update.state);
          if (lines.join() === reported) return;
          reported = lines.join();
          callbacks.current.onBreakpoints(lines);
        }),
      ],
    });
    view.current = editor;
    return () => editor.destroy();
  }, []); // Created once: then the editor owns its text and breakpoints (see initialValue), language and canPause.

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch(setDiagnostics(editor.state, diagnostics.flatMap((d) => toLintDiagnostic(editor, d))));
  }, [diagnostics]);

  const line = running?.line ?? null;
  const paused = running?.paused ?? false;
  const shown = running !== null;
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const doc = editor.state.doc;
    const effects: StateEffect<unknown>[] = [setRunning.of(shown ? { line, paused } : null)];
    // The line paused at scrolls into sight; one running doesn't, as it changes too often to follow.
    if (paused && line !== null && line <= doc.lines) {
      effects.push(EditorView.scrollIntoView(doc.line(line).from, { y: 'nearest' }));
    }
    editor.dispatch({ effects });
  }, [line, paused, shown]);

  return <div className="code-editor" ref={host} />;
}

/**
 * Where #include lines go: after the last of those that open the file, or else after its opening comments, as a
 * sketch's description is, or at its start.
 */
export function includeSpot(doc: Text): number {
  let afterInclude: number | null = null;
  let afterComment: number | null = null;
  let inComment = false;
  for (let number = 1; number <= doc.lines; number++) {
    const line = doc.line(number);
    const text = line.text.trim();
    const after = number < doc.lines ? doc.line(number + 1).from : line.to;
    if (inComment || text.startsWith('/*')) {
      inComment = !text.includes('*/');
      afterComment = after;
    } else if (text.startsWith('//')) {
      afterComment = after;
    } else if (/^#\s*(include|pragma once)\b/.test(text)) {
      afterInclude = after;
    } else if (text !== '') {
      break;
    }
  }
  return afterInclude ?? afterComment ?? 0;
}

/** Underlines the word the compiler pointed at. */
function toLintDiagnostic(editor: EditorView, diagnostic: Diagnostic): LintDiagnostic[] {
  const doc = editor.state.doc;
  if (diagnostic.line > doc.lines) return [];
  const line = doc.line(diagnostic.line);
  const from = Math.min(line.from + diagnostic.column - 1, line.to);
  const word = /^\w+/.exec(doc.sliceString(from, line.to))?.[0] ?? '';
  return [{ from, to: Math.min(from + Math.max(word.length, 1), line.to), severity: diagnostic.severity, message: diagnostic.message }];
}

class BreakpointMarker extends GutterMarker {
  toDOM() {
    const dot = document.createElement('span');
    dot.className = 'cm-breakpoint-dot';
    return dot;
  }
}

class PausedMarker extends GutterMarker {
  toDOM() {
    const arrow = document.createElement('span');
    arrow.className = 'cm-paused-arrow';
    return arrow;
  }
}

const BREAKPOINT = new BreakpointMarker();
const PAUSED = new PausedMarker();

const toggleEffect = StateEffect.define<{ at: number; on: boolean }>({
  map: ({ at, on }, changes) => ({ at: changes.mapPos(at), on }),
});

/** Breakpoints, each at the start of its line. Edits carry them along with the text they're on. */
const breakpointField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(breakpoints, transaction) {
    let next = breakpoints.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(toggleEffect)) continue;
      const { at, on } = effect.value;
      next = on ? next.update({ add: [BREAKPOINT.range(at)] }) : next.update({ filter: (from) => from !== at });
    }
    // An edit across a line's start leaves its breakpoint inside the line, where the margin doesn't show it.
    return transaction.docChanged ? breakpointsAt(transaction.newDoc, linesOf(transaction.newDoc, next)) : next;
  },
});

function breakpointsAt(doc: Text, lines: readonly number[]): RangeSet<GutterMarker> {
  const starts = lines.filter((line) => line >= 1 && line <= doc.lines).map((line) => doc.line(line).from);
  return RangeSet.of([...new Set(starts)].map((from) => BREAKPOINT.range(from)), true);
}

function breakpointLines(state: EditorState): number[] {
  return linesOf(state.doc, state.field(breakpointField));
}

function linesOf(doc: Text, breakpoints: RangeSet<GutterMarker>): number[] {
  const lines = new Set<number>();
  breakpoints.between(0, doc.length, (from) => {
    lines.add(doc.lineAt(from).number);
  });
  return [...lines].sort((a, b) => a - b);
}

function toggleBreakpoint(view: EditorView, at: number): boolean {
  const line = view.state.doc.lineAt(at);
  let on = true;
  view.state.field(breakpointField).between(line.from, line.from, () => {
    on = false;
  });
  view.dispatch({ effects: toggleEffect.of({ at: line.from, on }) });
  return true;
}

const setRunning = StateEffect.define<RunningLine | null>();

const runningField = StateField.define<RunningLine | null>({
  create: () => null,
  update(running, transaction) {
    for (const effect of transaction.effects) if (effect.is(setRunning)) running = effect.value;
    return running;
  },
});

/** The line running, or paused before, highlighted. */
const runningLine = EditorView.decorations.compute([runningField, 'doc'], (state) => {
  const running = state.field(runningField);
  if (running?.line == null || running.line > state.doc.lines) return Decoration.none;
  const line = Decoration.line({ class: running.paused ? 'cm-paused-line' : 'cm-running-line' });
  return Decoration.set(line.range(state.doc.line(running.line).from));
});

/** A margin left of the line numbers: a click sets or clears a line's breakpoint, and an arrow marks where it paused. */
const breakpointGutter = gutter({
  class: 'cm-breakpoints',
  markers: (view) => view.state.field(breakpointField),
  lineMarker(view, line) {
    const running = view.state.field(runningField);
    if (!running?.paused || running.line == null || running.line > view.state.doc.lines) return null;
    return view.state.doc.line(running.line).from === line.from ? PAUSED : null;
  },
  lineMarkerChange: (update) => update.startState.field(runningField) !== update.state.field(runningField),
  initialSpacer: () => BREAKPOINT,
  domEventHandlers: {
    mousedown(view, line) {
      return toggleBreakpoint(view, line.from);
    },
  },
});

const debugTheme = EditorView.baseTheme({
  '.cm-breakpoints .cm-gutterElement': {
    position: 'relative',
    width: '16px',
    cursor: 'pointer',
  },
  '.cm-breakpoint-dot, .cm-paused-arrow': {
    position: 'absolute',
    inset: '0',
    margin: 'auto',
  },
  '.cm-breakpoint-dot': {
    width: '10px',
    height: '10px',
    borderRadius: '50%',
  },
  '&light .cm-breakpoint-dot': { background: '#cf222e' },
  '&dark .cm-breakpoint-dot': { background: '#ff7b72' },
  // A triangle pointing right, over a breakpoint's dot if the line has one.
  '.cm-paused-arrow': {
    width: '0',
    height: '0',
    borderTop: '6px solid transparent',
    borderBottom: '6px solid transparent',
    borderLeft: '10px solid',
  },
  '&light .cm-paused-arrow': { borderLeftColor: '#e09b00' },
  '&dark .cm-paused-arrow': { borderLeftColor: '#f2c94c' },
  '&light .cm-running-line': { backgroundColor: '#fff3d180' },
  '&dark .cm-running-line': { backgroundColor: '#3a301280' },
  '&light .cm-paused-line': { backgroundColor: '#fff3d1', boxShadow: 'inset 3px 0 #e09b00' },
  '&dark .cm-paused-line': { backgroundColor: '#3a3012', boxShadow: 'inset 3px 0 #f2c94c' },
});
