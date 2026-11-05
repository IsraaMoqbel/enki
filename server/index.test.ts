import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { afterAll, beforeAll, expect, test } from 'vitest';

// The HTTP side of the compile server, started here on a free port with its default limits. It has no compilers
// outside Docker, so a compile it starts fails with a 500, which is enough to count against the rate limit.

let server: ChildProcess;
let url = '';

/** Starts the server with `env`, and gives its URL once it listens, or its exit code and output if it stops first. */
async function start(env: Record<string, string>): Promise<{ process: ChildProcess; url?: string; code?: number; output: string }> {
  const child = spawn(process.execPath, ['server/index.ts'], {
    env: { ...process.env, PORT: '0', ARDUINO_CLI: '/nonexistent/arduino-cli', SDCC: '/nonexistent/sdcc', ...env },
  });
  let output = '';
  const listening = new Promise<string | undefined>((resolve) => {
    const read = (chunk: Buffer) => {
      output += chunk;
      const port = /listening on port (\d+)/.exec(output)?.[1];
      if (port) resolve(`http://127.0.0.1:${port}`);
    };
    child.stdout!.on('data', read);
    child.stderr!.on('data', read);
    child.on('exit', () => resolve(undefined));
  });
  const started = await listening;
  return { process: child, url: started, code: child.exitCode ?? undefined, output };
}

beforeAll(async () => {
  const started = await start({ ENKI_WRITABLE: '1' });
  if (!started.url) throw new Error(started.output);
  server = started.process;
  url = started.url;
});

afterAll(async () => {
  server.kill();
  await once(server, 'exit');
});

const compile = (source: string, headers: Record<string, string> = {}) =>
  fetch(`${url}/api/compile`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ board: 'uno', source }),
  });

// Roadmap week 28.
test('too many programs from one address are told to wait', async () => {
  // Ten at once, as RATE_LIMIT_BURST is by default.
  for (let i = 0; i < 10; i++) expect((await compile('void setup() {}')).status).toBe(500);
  const refused = await compile('void setup() {}');
  expect(refused.status).toBe(429);
  // Then 20 a minute: one every 3 s.
  expect(refused.headers.get('retry-after')).toBe('3');
  expect(await refused.json()).toEqual({ error: 'Too many programs from your address. Try again in 3 seconds.' });
});

test('a program over 64 KB isn’t compiled, and says so', async () => {
  const response = await compile(`// ${'x'.repeat(70 * 1024)}`);
  expect(response.status).toBe(413);
  expect(await response.json()).toEqual({ error: 'The program is too long: 71 KB. The compiler takes up to 64 KB.' });
});

// Roadmap week 48.
test('a file beside the program whose name isn’t allowed, as one with a path, isn’t compiled', async () => {
  const post = (files: unknown) =>
    fetch(`${url}/api/compile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ board: 'uno', source: '', files }),
    });
  const outside = await post([{ name: '../../app/server/index.ts', text: '' }]);
  expect(outside.status).toBe(400);
  expect(await outside.json()).toEqual({ error: '../../app/server/index.ts needs to end in .h or .cpp.' });
  const pathToHeader = await post([{ name: '../helpers.h', text: '' }]);
  expect(await pathToHeader.json()).toEqual({ error: expect.stringMatching(/^A file’s name is letters, digits and _/) });
  // A sketch's own files are C++.
  expect((await post([{ name: 'helpers.c', text: '' }])).status).toBe(400);
  expect((await post({ 'helpers.h': '' })).status).toBe(400);
  expect((await post([{ name: 'helpers.h' }])).status).toBe(400);
});

test('the files beside a program count towards its 64 KB', async () => {
  const response = await fetch(`${url}/api/compile`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ board: 'uno', source: 'void setup() {}', files: [{ name: 'big.h', text: 'x'.repeat(65 * 1024) }] }),
  });
  expect(response.status).toBe(413);
});

test('behind a trusted proxy, each forwarded address has its own limit', async () => {
  const proxied = await start({ ENKI_WRITABLE: '1', TRUST_PROXY: '1', RATE_LIMIT_BURST: '1' });
  const post = (address: string) =>
    fetch(`${proxied.url}/api/compile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.9, ${address}` },
      body: JSON.stringify({ board: 'uno', source: '' }),
    });
  try {
    expect((await post('203.0.113.1')).status).toBe(500);
    expect((await post('203.0.113.1')).status).toBe(429);
    // The proxy adds the address it saw last; earlier ones come from the client, which can write anything there.
    expect((await post('203.0.113.2')).status).toBe(500);
  } finally {
    proxied.process.kill();
  }
});

test('the server won’t start on a writable file system unless told to', async () => {
  const refused = await start({});
  // Outside Docker there's no read-only root, or no /proc/mounts at all.
  expect(refused.url).toBeUndefined();
  expect(refused.output).toContain('The file system is writable');
});

test('the server won’t start with no compiles at once', async () => {
  const refused = await start({ ENKI_WRITABLE: '1', CONCURRENT_COMPILES: '0' });
  expect(refused.url).toBeUndefined();
  expect(refused.output).toContain('CONCURRENT_COMPILES must be a whole number, 1 or more');
});
