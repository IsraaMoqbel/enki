import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { CompileRequest } from '../shared/compileApi.ts';
import { compileSketch, isTargetId } from './compile.ts';

const PORT = Number(process.env.PORT ?? 3001);
const MAX_BODY_BYTES = 100_000;
// Each compile runs gcc; running more at once slows every request down.
const MAX_CONCURRENT_COMPILES = 2;

let activeCompiles = 0;

const server = createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/api/health') return send(res, 200, { ok: true });
    if (req.method === 'POST' && req.url === '/api/compile') return await handleCompile(req, res);
    send(res, 404, { error: 'Not found' });
  } catch (error) {
    console.error(error);
    send(res, 500, { error: 'The compiler failed to run' });
  }
});

async function handleCompile(req: IncomingMessage, res: ServerResponse) {
  const body = await readBody(req);
  if (body === null) return send(res, 413, { error: 'The program is too large' });
  const request = parseRequest(body);
  if (!request) return send(res, 400, { error: 'Expected JSON: {"board": "uno", "source": "..."}' });
  if (activeCompiles >= MAX_CONCURRENT_COMPILES) return send(res, 503, { error: 'The compiler is busy, try again' });

  activeCompiles++;
  try {
    send(res, 200, await compileSketch(request.source, request.board, request.symbols));
  } finally {
    activeCompiles--;
  }
}

function parseRequest(body: string): CompileRequest | null {
  try {
    const { board, source, symbols } = JSON.parse(body);
    if (!isTargetId(board) || typeof source !== 'string') return null;
    return { board, source, symbols: symbols === true };
  } catch {
    return null;
  }
}

/** Reads the request body, or returns null once it passes MAX_BODY_BYTES. */
async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

// Node closes idle connections after 5 s by default. A client or proxy that reuses a connection just as the server
// closes it gets "socket closed" instead of a reply, so keep idle connections longer than clients do.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

server.listen(PORT, () => console.log(`Compile server listening on port ${PORT}`));
