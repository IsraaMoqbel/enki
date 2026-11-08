// Runs the PIC comparison programs on the simulator in MPLAB X, through its command-line debugger MDB, and records how
// each one ends: the PIC16F877A's (src/sim/pic/comparison) in firmware/pic-comparison/mplab.json, the PIC16F84A's
// (src/sim/pic/comparison/pic16f84a.ts) in firmware/pic16f84a-comparison/mplab.json, and the PIC18F4550's
// (src/sim/pic18/comparison) in firmware/pic18-comparison/mplab.json. The tests check Enki against those files, so they
// don't need MPLAB X. Run with `npm run pic-comparison`, or `npm run pic-comparison -- pic18` for one family. If MPLAB
// X isn't installed in /Applications/microchip, set MDB to the path of its mdb.sh.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ComparisonFamily, MplabRecording, PicSnapshot } from '../src/sim/pic/comparison/snapshot.ts';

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
const FAMILIES: Record<string, ComparisonFamily<{ name: string; mplabDiffers?: string }>> = {
  pic16: (await import('../src/sim/pic/comparison/snapshot.ts')).PIC16_COMPARISON,
  pic16f84a: (await import('../src/sim/pic/comparison/pic16f84a.ts')).PIC16F84A_COMPARISON,
  pic18: (await import('../src/sim/pic18/comparison/snapshot.ts')).PIC18_COMPARISON,
};

/** How long MDB waits for a program to reach `done`. The longest program takes a few milliseconds. */
const WAIT_MS = 10_000;

const chosen = process.argv.slice(2);
const unknown = chosen.filter((name) => !FAMILIES[name]);
if (unknown.length) {
  throw new Error(`No PIC family called ${unknown.join(', ')}: try ${Object.keys(FAMILIES).join(' or ')}`);
}
const mdb = findMdb();
for (const name of chosen.length ? chosen : Object.keys(FAMILIES)) compare(FAMILIES[name]);

/** Runs a family's programs in MPLAB X, records how they end, and says which end differently in Enki. */
function compare(family: ComparisonFamily<{ name: string; mplabDiffers?: string }>): void {
  const work = mkdtempSync(join(tmpdir(), 'enki-mplab-'));
  const dump = `x /r${family.dataBytes}xb 0x0`;
  try {
    const programs = family.programs.map((program, index) => {
      const { hex, done, fingerprint, stimulus } = family.build(program);
      const file = join(work, `${index}.hex`);
      writeFileSync(file, hex);
      const scl = stimulus === undefined ? null : join(work, `${index}.scl`);
      if (scl) writeFileSync(scl, stimulus!);
      return { program, done, fingerprint, file, scl };
    });

    // One MDB session runs every program: each `program` command resets the simulated chip and clears its RAM.
    const script = join(work, 'commands.txt');
    writeFileSync(
      script,
      [
        `device ${family.device}`,
        'hwtool SIM',
        // A stimulus is attached after programming, and cleared before the next program, which can't be programmed
        // while one is attached.
        ...programs.flatMap(({ done, file, scl }, index) => [
          `echo enki-start ${index}`,
          `program ${file}`,
          ...(scl ? [`stim ${scl}`] : []),
          `break *0x${done.toString(16)}`,
          'run',
          `wait ${WAIT_MS}`,
          'halt',
          'stopwatch',
          dump,
          'delete',
          ...(scl ? ['stim'] : []),
        ]),
        'quit',
        '',
      ].join('\n'),
    );
    console.log(`Running ${programs.length} ${family.device} programs in ${mdb}…`);
    const output = execFileSync(mdb, [script], { cwd: work, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

    const version = mdb.match(/mplabx\/([^/]+)/)?.[1] ?? '';
    const recording: MplabRecording = { mplab: `MPLAB X ${version} simulator`, programs: {} };
    const problems: string[] = [];
    const results = splitByProgram(output);
    let matching = 0;
    programs.forEach(({ program, done, fingerprint }, index) => {
      const mplab = readSnapshot(results.get(index) ?? '', done, dump, family);
      if (typeof mplab === 'string') {
        problems.push(`${program.name}: ${mplab}`);
        return;
      }
      recording.programs[program.name] = { fingerprint, ...mplab };
      const found = family.differences(mplab, family.runOnEnki(program));
      if (!found.length && !program.mplabDiffers) matching++;
      else if (!found.length) problems.push(`${program.name}: MPLAB X now agrees with Enki; remove its mplabDiffers`);
      else if (!program.mplabDiffers) problems.push(`${program.name}:\n  ${found.slice(0, 8).join('\n  ')}`);
    });

    const recordingFile = new URL(`../${family.recording}`, import.meta.url);
    mkdirSync(dirname(recordingFile.pathname), { recursive: true });
    writeFileSync(recordingFile, `${JSON.stringify(recording, null, 2)}\n`);
    const expected = programs.filter(({ program }) => !program.mplabDiffers).length;
    console.log(`Recorded ${Object.keys(recording.programs).length} programs in ${family.recording}.`);
    console.log(`${matching} of the ${expected} programs that should match end the same way in Enki.`);
    if (problems.length) console.log(`\n${problems.join('\n\n')}\n`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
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
function readSnapshot(
  text: string,
  done: number,
  dump: string,
  family: ComparisonFamily<{ name: string }>,
): PicSnapshot | string {
  const stop = /Stop at\s+address:0x([0-9a-f]+)/i.exec(text);
  if (!stop || Number.parseInt(stop[1], 16) !== done) {
    return `didn't reach done (0x${done.toString(16)}) in MPLAB X${stop ? `; stopped at 0x${stop[1]}` : ''}`;
  }
  const cycles = /Stopwatch cycle count = (\d+)/.exec(text);
  // The memory dump is the lines after the `x` command, up to a blank line.
  const printed = text.split(dump)[1]?.split(/\n\s*\n/)[0] ?? '';
  const bytes = printed.match(/\b[0-9a-f]{2}\b/gi) ?? [];
  if (!cycles || bytes.length !== family.dataBytes) return 'MDB printed something unexpected';
  return { cycles: Number(cycles[1]), memory: family.compared(bytes.map((byte) => byte.toLowerCase())) };
}
