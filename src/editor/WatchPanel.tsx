import type { CodeWatch, WatchedVariable } from '../sim/codeDebugger';

interface Props {
  watch: CodeWatch;
  paused: boolean;
  /** Whether the debugger knows the program's local variables, which it shows while paused. */
  hasLocals: boolean;
  /** What's worth knowing about what the watch shows on this board. */
  note?: string;
}

/** The variables of the Code tab's program while it runs: its globals, and while paused, the locals where it is. */
export function WatchPanel({ watch, paused, hasLocals, note }: Props) {
  return (
    <section className="code-watch" aria-label="Variables">
      <h3>Global variables</h3>
      {watch.globals.length ? <Values variables={watch.globals} /> : <p className="code-watch-note">None.</p>}
      {note && <p className="code-watch-note">{note}</p>}
      {watch.locals ? (
        <>
          <h3>
            In <code>{watch.locals.function}()</code>
          </h3>
          {watch.locals.variables.length ? (
            <Values variables={watch.locals.variables} />
          ) : (
            <p className="code-watch-note">No local variables here.</p>
          )}
        </>
      ) : (
        hasLocals && !paused && <p className="code-watch-note">Local variables show while the program is paused.</p>
      )}
    </section>
  );
}

function Values({ variables }: { variables: WatchedVariable[] }) {
  return (
    <dl>
      {variables.map(({ name, value }, index) => (
        <div key={`${index}:${name}`}>
          <dt>{name}</dt>
          {value === null ? (
            <dd title="The compiler hasn’t kept it here, or it’s a kind of value Enki can’t show, such as a pointer">–</dd>
          ) : (
            <dd>{value}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}
