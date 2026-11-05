import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import type { CompileRequest } from '../shared/compileApi.ts';
import { programFilesProblem, type ProgramFile } from '../shared/programFiles.ts';
import { compileSketch, compiledLanguage, isBoardId } from './compile.ts';
import { CompileQueue } from './compileQueue.ts';
import { RateLimiter } from './rateLimit.ts';

const PORT = Number(process.env.PORT ?? 3001);
/**
 * The longest program compiled, with the files beside it, in bytes of UTF-8. Programs made from flowcharts are a few
 * kilobytes.
 */
const MAX_SOURCE_BYTES = 64 * 1024;
// JSON escapes some characters, such as a newline as \n.
const MAX_BODY_BYTES = 4 * MAX_SOURCE_BYTES;
/**
 * Compiles run at once: CONCURRENT_COMPILES, about one for each of the server's CPUs, as each runs gcc and more at
 * once slows every one down. A compile that finds them all busy waits for one, for up to COMPILE_WAIT_SECONDS, behind
 * at most MAX_WAITING others, each holding its program meanwhile.
 */
const CONCURRENT_COMPILES = Number(process.env.CONCURRENT_COMPILES ?? 2);
const COMPILE_WAIT_SECONDS = Number(process.env.COMPILE_WAIT_SECONDS ?? 30);
const MAX_WAITING = 100;
const queue = new CompileQueue(CONCURRENT_COMPILES, COMPILE_WAIT_SECONDS * 1000, MAX_WAITING);
/**
 * Compiles each client address may start: RATE_LIMIT_BURST at once, then RATE_LIMIT_PER_MINUTE. A class behind one
 * school address shares them, so a server for one school can raise them.
 */
const limiter = new RateLimiter(Number(process.env.RATE_LIMIT_PER_MINUTE ?? 20), Number(process.env.RATE_LIMIT_BURST ?? 10));
/** Behind a reverse proxy, every request comes from the proxy: TRUST_PROXY=1 takes the address it forwards instead. */
const TRUST_PROXY = process.env.TRUST_PROXY === '1';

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
  if (body === null) return send(res, 413, { error: tooLong() });
  const request = parseRequest(body);
  if (!request) return send(res, 400, { error: 'Expected JSON: {"board": "uno", "source": "..."}' });
  const { source, board, symbols, lines, files } = request;
  const problem = programFilesProblem(files, compiledLanguage(board));
  if (problem) return send(res, 400, { error: problem });
  const bytes = [source, ...files.map((file) => file.text)].reduce((sum, text) => sum + Buffer.byteLength(text), 0);
  if (bytes > MAX_SOURCE_BYTES) return send(res, 413, { error: tooLong(bytes) });
  const wait = limiter.take(clientAddress(req));
  if (wait) {
    const error = `Too many programs from your address. Try again in ${wait} second${wait === 1 ? '' : 's'}.`;
    return send(res, 429, { error }, { 'retry-after': String(wait) });
  }

  // A client that goes away while its program waits, as when its page closes, gives its place back.
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  const result = await queue.run(() => compileSketch(source, board, { symbols, lines, files }), gone.signal);
  if (res.destroyed) return;
  if (!result) return send(res, 503, { error: 'The compiler is busy, try again' });
  send(res, 200, result);
}

function tooLong(bytes?: number): string {
  const size = bytes === undefined ? '' : `: ${Math.ceil(bytes / 1024)} KB`;
  return `The program is too long${size}. The compiler takes up to ${MAX_SOURCE_BYTES / 1024} KB.`;
}

/** Where the request comes from: the address the proxy last added, behind a trusted one, else the connection's. */
function clientAddress(req: IncomingMessage): string {
  const forwarded = TRUST_PROXY ? req.headers['x-forwarded-for'] : undefined;
  const last = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded)?.split(',').at(-1)?.trim();
  return last || req.socket.remoteAddress || 'unknown';
}

function parseRequest(body: string): Required<CompileRequest> | null {
  try {
    const { board, source, symbols, lines, files = [] } = JSON.parse(body);
    if (!isBoardId(board) || typeof source !== 'string' || !Array.isArray(files) || !files.every(isFile)) return null;
    // Only the fields a file has.
    const named = files.map(({ name, text }: ProgramFile) => ({ name, text }));
    return { board, source, symbols: symbols === true, lines: lines === true, files: named };
  } catch {
    return null;
  }
}

function isFile(value: unknown): value is ProgramFile {
  const file = value as Partial<ProgramFile> | null;
  return typeof file === 'object' && file !== null && typeof file.name === 'string' && typeof file.text === 'string';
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

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

/**
 * Whether the root file system is mounted read-only, as compose.yaml runs it: the compilers run on programs from
 * anyone, so nothing they do should outlast the request. False where there's no /proc/mounts to say.
 */
async function readOnly(): Promise<boolean> {
  const mounts = await readFile('/proc/mounts', 'utf8').catch(() => '');
  const root = mounts.split('\n').find((line) => line.split(' ')[1] === '/');
  return root?.split(' ')[3]?.split(',').includes('ro') ?? false;
}

if (!(Number.isInteger(CONCURRENT_COMPILES) && CONCURRENT_COMPILES >= 1 && COMPILE_WAIT_SECONDS >= 0)) {
  console.error('CONCURRENT_COMPILES must be a whole number, 1 or more, and COMPILE_WAIT_SECONDS 0 or more.');
  process.exit(1);
}

if (!(await readOnly()) && process.env.ENKI_WRITABLE !== '1') {
  console.error('The file system is writable. Run the server read-only, as compose.yaml does, or set ENKI_WRITABLE=1.');
  process.exit(1);
}

// Node closes idle connections after 5 s by default. A client or proxy that reuses a connection just as the server
// closes it gets "socket closed" instead of a reply, so keep idle connections longer than clients do.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

server.listen(PORT, () => console.log(`Compile server listening on port ${(server.address() as AddressInfo).port}`));
