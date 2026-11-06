import { useState, type KeyboardEvent, type ReactNode } from 'react';

interface Props {
  /** The program's own file, whose tab comes first: sketch.ino, sketch.c or main.py. */
  main: string;
  /** The user's own files beside it, in tab order. */
  files: readonly string[];
  /** The file whose tab is open, or null for the program's. */
  open: string | null;
  /** The files with an error to show, null for the program's. */
  withErrors: ReadonlySet<string | null>;
  onOpen: (name: string | null) => void;
  /** Why `name` won't do for a file, given the others' names, or null if it will. */
  nameProblem: (name: string, others: readonly string[]) => string | null;
  onAdd: (name: string) => void;
  onRename: (from: string, to: string) => void;
  onDelete: (name: string) => void;
  /** Buttons at the end of the row, for what goes in the open file. */
  actions?: ReactNode;
}

/**
 * Tabs for the program and the user's own files beside it (roadmap week 48): + adds one, a double click renames one,
 * and × deletes it. A name is typed in the tab row, and why it won't do shows beside it.
 */
export function FileTabs({ main, files, open, withErrors, onOpen, nameProblem, onAdd, onRename, onDelete, actions }: Props) {
  // The file being renamed, or '' for a new one; null while no name is being typed.
  const [naming, setNaming] = useState<string | null>(null);
  const [name, setName] = useState('');
  const others = files.filter((file) => file !== naming);
  const problem = naming !== null && name.trim() ? nameProblem(name.trim(), others) : null;

  const startNaming = (file: string) => {
    setNaming(file);
    setName(file);
  };
  const finish = () => {
    const typed = name.trim();
    if (naming === null || nameProblem(typed, others)) return;
    if (naming === '') onAdd(typed);
    else if (typed !== naming) onRename(naming, typed);
    setNaming(null);
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') finish();
    if (event.key === 'Escape') setNaming(null);
  };

  const tab = (file: string | null, label: string) => (
    <button
      role="tab"
      aria-selected={open === file}
      className={withErrors.has(file) ? 'has-error' : undefined}
      title={withErrors.has(file) ? `${label} has an error` : file === null ? undefined : 'Double-click to rename'}
      onClick={() => onOpen(file)}
      onDoubleClick={file === null ? undefined : () => startNaming(file)}
    >
      {label}
    </button>
  );

  const input = (
    <input
      autoFocus
      aria-label={naming ? `New name for ${naming}` : 'Name of the new file'}
      aria-invalid={problem !== null}
      value={name}
      placeholder={main.endsWith('.py') ? 'helpers.py' : 'helpers.h'}
      onChange={(event) => setName(event.target.value)}
      // Renaming, what's typed replaces the name before its ending.
      onFocus={(event) => event.target.setSelectionRange(0, Math.max(event.target.value.lastIndexOf('.'), 0))}
      onKeyDown={onKey}
      onBlur={() => setNaming(null)}
      size={Math.max(name.length, 10)}
      spellCheck={false}
    />
  );

  return (
    <div className="file-tabs">
      <div role="tablist" aria-label="Files">
        {tab(null, main)}
        {files.map((file) =>
          naming === file ? (
            <span key={file}>{input}</span>
          ) : (
            <span key={file} className="file-tab">
              {tab(file, file)}
              <button
                className="delete-file"
                aria-label={`Delete ${file}`}
                title={`Delete ${file}`}
                onClick={() => confirm(`Delete ${file}? What’s in it goes too.`) && onDelete(file)}
              >
                ×
              </button>
            </span>
          ),
        )}
        {naming === '' ? (
          input
        ) : (
          <button className="add-file" onClick={() => startNaming('')} title={`Add a file of your own beside ${main}`}>
            + File
          </button>
        )}
        {actions && <span className="file-actions">{actions}</span>}
      </div>
      {naming !== null && (
        <p className={problem ? 'file-name-problem' : 'file-name-hint'} role={problem ? 'alert' : undefined}>
          {problem ?? 'Press Enter to keep the name, or Esc to leave it.'}
        </p>
      )}
    </div>
  );
}
