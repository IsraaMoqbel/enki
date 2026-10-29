// Runs the PIC comparison programs (src/sim/pic/comparison/programs.ts) on the simulator in MPLAB X, through its
// command-line debugger MDB, and records how each one ends in firmware/pic-comparison/mplab.json. The tests check Enki
// against that file, so they don't need MPLAB X. Run with `npm run pic-comparison`. If MPLAB X isn't installed in
// /Applications/microchip, set MDB to the path of its mdb.sh.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MplabRecording, PicSnapshot } from '../src/sim/pic/comparison/snapshot.ts';

// The simulator imports without file extensions, as Vite allows. Node needs them, so ".ts" is tried when an import
// isn't found.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.')) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});
const { COMPARISON_PROGRAMS } = await import('../src/sim/pic/comparison/programs.ts');
const { COMPARED_ADDRESSES, CONFIG_WORD, assembleProgram, differences, fingerprint, runOnEnki } = await import(
  '../src/sim/pic/comparison/snapshot.ts'
);
const { writePicHex } = await import('../src/sim/pic/picHex.ts');

const OUTPUT = new URL('../firmware/pic-comparison/mplab.json', import.meta.url);
/** How long MDB waits for a program to reach `done`. The longest program takes a few milliseconds. */
const WAIT_MS = 10_000;

const mdb = findMdb();
const work = mkdtempSync(join(tmpdir(), 'enki-mplab-'));
try {
  const programs = COMPARISON_PROGRAMS.map((program, index) => {
    const { words, done } = assembleProgram(program);
    const hex = join(work, `${index}.hex`);
    writeFileSync(hex, writePicHex(words, CONFIG_WORD));
    return { program, words, done, hex };
  });

  // One MDB session runs every program: each `program` command resets the simulated chip and clears its RAM.
  const script = join(work, 'commands.txt');
  writeFileSync(
    script,
    [
      'device PIC16F877A',
      'hwtool SIM',
      ...programs.flatMap(({ done, hex }, index) => [
        `echo enki-start ${index}`,
        `program ${hex}`,
        `break *0x${done.toString(16)}`,
        'run',
        `wait ${WAIT_MS}`,
        'halt',
        'stopwatch',
        'x /r512xb 0x0',
        'delete',
      ]),
      'quit',
      '',
    ].join('\n'),
  );
  console.log(`Running ${programs.length} programs in ${mdb}…`);
  const output = execFileSync(mdb, [script], { cwd: work, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

  const recording: MplabRecording = { mplab: `MPLAB X ${mdb.match(/mplabx\/([^/]+)/)?.[1] ?? ''} simulator`, programs: {} };
  const problems: string[] = [];
  const results = splitByProgram(output);
  let matching = 0;
  programs.forEach(({ program, words, done }, index) => {
    const mplab = readSnapshot(results.get(index) ?? '', done);
    if (typeof mplab === 'string') {
      problems.push(`${program.name}: ${mplab}`);
      return;
    }
    recording.programs[program.name] = { fingerprint: fingerprint(words), ...mplab };
    const found = differences(mplab, runOnEnki(program));
    if (!found.length && !program.mplabDiffers) matching++;
    else if (!found.length) problems.push(`${program.name}: MPLAB X now agrees with Enki; remove its mplabDiffers`);
    else if (!program.mplabDiffers) problems.push(`${program.name}:\n  ${found.slice(0, 8).join('\n  ')}`);
  });

  writeFileSync(OUTPUT, `${JSON.stringify(recording, null, 2)}\n`);
  const expected = programs.filter(({ program }) => !program.mplabDiffers).length;
  console.log(`Recorded ${Object.keys(recording.programs).length} programs in firmware/pic-comparison/mplab.json.`);
  console.log(`${matching} of the ${expected} programs that should match end the same way in Enki.`);
  if (problems.length) console.log(`\n${problems.join('\n\n')}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

/** MDB from $MDB, or from the newest MPLAB X in /Applications/microchip. */
function findMdb(): string {
  if (process.env.MDB) return process.env.MDB;
  const root = '/Applications/microchip/mplabx';
  const newest = existsSync(root)
    ? readdirSync(root)
        .filter((name) => /^v\d/.test(name))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .at(-1)
    : undefined;
  const path = newest && join(root, newest, 'mplab_platform/bin/mdb.sh');
  if (!path || !existsSync(path)) throw new Error('MPLAB X not found: install it, or set MDB to the path of mdb.sh');
  return path;
}

/** MDB's output for each program, by its index. */
function splitByProgram(output: string): Map<number, string> {
  const parts = output.split(/^.*enki-start (\d+).*$/m);
  const byIndex = new Map<number, string>();
  for (let i = 1; i < parts.length; i += 2) byIndex.set(Number(parts[i]), parts[i + 1]);
  return byIndex;
}

/** How the program ended, from MDB's output for it, or what went wrong. */
function readSnapshot(text: string, done: number): PicSnapshot | string {
  const stop = /Stop at\s+address:0x([0-9a-f]+)/i.exec(text);
  if (!stop || Number.parseInt(stop[1], 16) !== done) {
    return `didn't reach done (0x${done.toString(16)}) in MPLAB X${stop ? `; stopped at 0x${stop[1]}` : ''}`;
  }
  const cycles = /Stopwatch cycle count = (\d+)/.exec(text);
  // The memory dump is the lines after the `x` command, up to a blank line.
  const dump = text.split('x /r512xb 0x0')[1]?.split(/\n\s*\n/)[0] ?? '';
  const bytes = dump.match(/\b[0-9a-f]{2}\b/gi) ?? [];
  if (!cycles || bytes.length !== 512) return 'MDB printed something unexpected';
  return {
    cycles: Number(cycles[1]),
    memory: COMPARED_ADDRESSES.map((address) => bytes[address].toLowerCase()).join(''),
  };
}
