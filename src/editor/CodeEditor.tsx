import { cpp } from '@codemirror/lang-cpp';
import { lintGutter, setDiagnostics, type Diagnostic as LintDiagnostic } from '@codemirror/lint';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, basicSetup } from 'codemirror';
import { useEffect, useRef } from 'react';
import type { Diagnostic } from '../../shared/compileApi';

interface Props {
  /** Text when the editor first opens. Later changes to it are ignored; the editor owns its text. */
  initialValue: string;
  onChange: (value: string) => void;
  diagnostics: Diagnostic[];
}

export function CodeEditor({ initialValue, onChange, diagnostics }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const editor = new EditorView({
      parent: host.current!,
      doc: initialValue,
      extensions: [
        basicSetup,
        cpp(),
        lintGutter(),
        dark ? oneDark : [],
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString());
        }),
      ],
    });
    view.current = editor;
    return () => editor.destroy();
  }, []); // Created once: after this the editor owns its text (see initialValue).

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch(setDiagnostics(editor.state, diagnostics.flatMap((d) => toLintDiagnostic(editor, d))));
  }, [diagnostics]);

  return <div className="code-editor" ref={host} />;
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
