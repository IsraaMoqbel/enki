import { describe, expect, test } from 'vitest';
import type { CompileResponse } from '../shared/compileApi.ts';
import { pinToggleTimes } from '../src/sim/measure.ts';
import { Uno } from '../src/sim/uno.ts';

const SERVER = process.env.COMPILE_SERVER_URL ?? 'http://localhost:3001';
const serverUp = await fetch(`${SERVER}/api/health`).then(
  (response) => response.ok,
  () => false,
);

async function compile(body: unknown): Promise<{ status: number; result: CompileResponse }> {
  const response = await fetch(`${SERVER}/api/compile`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, result: (await response.json()) as CompileResponse };
}

// These run only while the compile server is up (`npm run server`).
describe.skipIf(!serverUp)('compile server', () => {
  test('compiles Arduino blink into a program that toggles pin 13 every 500 ms', async () => {
    const source = `
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;
    const { result } = await compile({ board: 'uno', source });
    if (!result.ok) throw new Error(result.output);

    const toggles = pinToggleTimes(new Uno(result.hex), 13, 1.6);
    expect(toggles.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < toggles.length; i++) {
      expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.5, 2);
    }
  }, 60_000);

  test('reports compile errors with their line', async () => {
    const source = 'void setup() {\n  pinModee(13, OUTPUT);\n}\n\nvoid loop() {}\n';
    const { result } = await compile({ board: 'uno', source });

    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ line: 2, severity: 'error', message: expect.stringContaining('pinModee') }),
    );
  }, 60_000);

  test('rejects an unknown board', async () => {
    const { status } = await compile({ board: 'toaster', source: '' });
    expect(status).toBe(400);
  });
});
