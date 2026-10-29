import type { BoardId, CompileResponse } from '../shared/compileApi';

/** Sends a sketch to the compile server. Throws if the server can't be reached or refuses the request. */
export async function compileSketch(source: string, board: BoardId): Promise<CompileResponse> {
  let response: Response;
  try {
    response = await fetch('/api/compile', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ board, source }),
    });
  } catch {
    throw new Error(UNREACHABLE);
  }

  const body = await response.json().catch(() => null);
  if (response.ok && body) return body as CompileResponse;
  // The dev server's proxy answers with an empty error when the compile server is down.
  throw new Error(body?.error ?? UNREACHABLE);
}

const UNREACHABLE = 'Can’t reach the compile server. Start it with “npm run server”.';
