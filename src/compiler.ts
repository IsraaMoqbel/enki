import type { CompiledBoardId, CompileOptions, CompileResponse } from '../shared/compileApi';

/**
 * Sends a sketch to the compile server. With `symbols`, the reply also says where global variables are, and with
 * `lines`, where each line's code is, for the debugger. Throws if the server can't be reached or refuses the request.
 */
export async function compileSketch(
  source: string,
  board: CompiledBoardId,
  options: CompileOptions = {},
): Promise<CompileResponse> {
  let response: Response;
  try {
    response = await fetch('/api/compile', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ board, source, ...options }),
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
