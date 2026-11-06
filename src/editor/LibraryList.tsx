import type { Library } from '../../shared/libraries';

interface Props {
  /** The libraries the board's sketches can use (librariesFor). */
  libraries: readonly Library[];
  /** The board's name, and the file whose tab is open, which Include adds to. */
  board: string;
  file: string;
  /** The open file's text, to tell which libraries it already includes. */
  text: string;
  onInclude: (library: Library) => void;
  onClose: () => void;
}

/**
 * The libraries the compile server has for the board (roadmap week 49), each with what it's for, how to use it and
 * what Enki doesn't simulate of it. Include adds its #include lines to the open file.
 */
export function LibraryList({ libraries, board, file, text, onInclude, onClose }: Props) {
  return (
    <section className="libraries" aria-label="Libraries">
      <div className="libraries-head">
        <p>
          Libraries for the {board}. <strong>Include</strong> adds a library’s <code>#include</code> to {file}.
        </p>
        <button onClick={onClose}>Close</button>
      </div>
      <ul>
        {libraries.map((library) => {
          const included = library.includes.every((header) => includes(text, header));
          return (
            <li key={library.name}>
              <div>
                <strong>{library.name}</strong>{' '}
                <span className="library-version">{library.version ?? 'comes with Arduino'}</span>
                <p>
                  {library.about}{' '}
                  <a href={library.docs} target="_blank" rel="noreferrer">
                    How to use it
                  </a>
                  {library.note && <em> {library.note}</em>}
                </p>
              </div>
              <button onClick={() => onInclude(library)} disabled={included}>
                {included ? 'Included' : 'Include'}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Whether `text` includes `header`, with <> or "". */
export function includes(text: string, header: string): boolean {
  const name = header.replace(/[.]/g, '\\.');
  return new RegExp(`^\\s*#\\s*include\\s*[<"]${name}[>"]`, 'm').test(text);
}
