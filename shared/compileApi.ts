// Request and response types of the compile server, shared by the server and the app.

export const BOARD_IDS = ['uno', 'nano', 'mega'] as const;
export type BoardId = (typeof BOARD_IDS)[number];

export interface CompileRequest {
  board: BoardId;
  source: string;
}

/** A compiler message about one place in the sketch. Lines and columns start at 1. */
export interface Diagnostic {
  line: number;
  column: number;
  severity: 'error' | 'warning';
  message: string;
}

export type CompileResponse =
  | { ok: true; hex: string; diagnostics: Diagnostic[] }
  // `output` is the full compiler output, for errors that have no line (such as linker errors).
  | { ok: false; diagnostics: Diagnostic[]; output: string };
