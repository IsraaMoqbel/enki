/** The Code tab's program for a board, as App keeps it: what the user typed, or else the board's starter. */
export interface CodeTabProgram {
  /** The Code tab's programs, by codeKey (App.tsx). */
  sources: Readonly<Record<string, string>>;
  /** The board's codeKey. */
  key: string;
  /** What the Code tab shows for the board until something is put there. */
  starter: string;
  /** The program the open example put there, if an example is open. */
  example?: string;
}

/**
 * The Code tab's programs with `code` (made from the flowchart) as the board's, to go on editing by hand, and whether
 * that replaces a program of the user's own: one that isn't empty, the board's starter, the open example's program or
 * `code` already. The other boards' programs stay as they are.
 */
export function takeChartCode(
  { sources, key, starter, example }: CodeTabProgram,
  code: string,
): { sources: Record<string, string>; replaces: boolean } {
  const current = sources[key] ?? starter;
  const same = (text: string | undefined) => text !== undefined && text.trim() === current.trim();
  return { sources: { ...sources, [key]: code }, replaces: ![starter, example, code, ''].some(same) };
}
