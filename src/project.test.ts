import { expect, test, vi } from 'vitest';
import eepromCheckHex from '../firmware/eeprom-check/eeprom-check.hex?raw';
import { PICO_STARTER, STARTER, exampleOn } from './examples/examples';
import { BOARDS } from './sim/boards';
import { erasedEeprom } from './sim/eeprom';
import {
  eepromsFromJson,
  eepromsToJson,
  keepEeproms,
  keptEeproms,
  keptFromJson,
  keptToJson,
  projectFromHash, projectFromJson, projectLink, projectToJson, type Project } from './project';

const project: Project = {
  board: 'pic16f877a',
  view: 'flowchart',
  flowchart: {
    variables: [{ name: 'count', type: 'whole', initial: '0' }],
    setup: [{ id: 's', type: 'print', text: '"Starting"', newLine: true }],
    loop: [
      {
        id: 'w',
        type: 'while',
        condition: 'count < 3',
        body: [
          { id: 'add', type: 'setVariable', variable: 'count', value: 'count + 1' },
          { id: 'if', type: 'if', condition: 'button1.pressed', then: [{ id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} }], else: [] },
        ],
      },
      { id: 'rep', type: 'repeat', times: '2', body: [{ id: 'pin', type: 'writePin', pin: 'RB1', level: 'LOW' }] },
      { id: 'wait', type: 'delay', milliseconds: '500' },
      { id: 'p', type: 'print', text: 'count', newLine: false },
    ],
  },
  parts: [
    {
      id: 'led',
      kind: 'led',
      name: 'lamp',
      pins: { pin: 'RC2' },
      at: { x: 360, y: -40 },
      wires: { pin: { bends: [{ x: 300, y: -60 }], colour: 'blue' } },
    },
    { id: 'b', kind: 'button', name: 'button1', pins: { pin: 'RB0' } },
    { id: 'k', kind: 'potentiometer', name: 'knob1', pins: { pin: 'RA0' }, value: 300 },
    { id: 'd', kind: 'sevenSegment', name: 'digit', pins: { a: 'RD0', b: 'RD1', c: 'RD2', d: 'RD3', e: 'RD4', f: 'RD5', g: 'RD6', dp: 'RD7' }, variant: 'anode' },
    { id: 'l', kind: 'lcd', name: 'screen', pins: { rs: 'RC0', e: 'RC1', d4: 'RB4', d5: 'RB5', d6: 'RB6', d7: 'RB7' }, variant: 'pins' },
  ],
  code: { arduino: STARTER.code!('uno'), pic16f877a: '#include <enki.h>\nvoid main(void) {}\n' },
  files: {
    arduino: [
      { name: 'tunes.h', text: '#pragma once\n\nvoid playTune();\n' },
      { name: 'tunes.cpp', text: '#include <Arduino.h>\n#include "tunes.h"\n\nvoid playTune() {}\n' },
    ],
    pic16f877a: [{ name: 'motor.h', text: '#pragma once\n' }],
  },
};

/** The project's JSON with `change` made to it. */
function changed(change: (json: Record<string, any>) => void): string {
  const json = JSON.parse(projectToJson(project));
  change(json);
  return JSON.stringify(json);
}

test('a saved project opens as it was', () => {
  expect(projectFromJson(projectToJson(project))).toEqual(project);
});

test('a link opens the project, and is short enough to send', async () => {
  const link = await projectLink(project, 'https://enki.example/');
  expect(link).toMatch(/^https:\/\/enki\.example\/#project=[\w-]+$/);
  expect(link.length).toBeLessThan(projectToJson(project).length);
  expect(await projectFromHash(link.slice(link.indexOf('#')))).toEqual(project);
});

// Roadmap week 47.
test('a Pico project keeps its MicroPython program, beside the other boards’, in a file, a link and the browser', async () => {
  const { flowchart, parts, code } = exampleOn(PICO_STARTER, BOARDS.pico);
  const pico: Project = {
    board: 'pico',
    view: 'code',
    flowchart,
    parts,
    code: { ...project.code, pico: code },
    files: { ...project.files, pico: [{ name: 'tunes.py', text: 'def play():\n    pass\n' }] },
  };
  expect(code).toContain('from machine import ADC, PWM, Pin');
  expect(projectFromJson(projectToJson(pico))).toEqual(pico);
  const link = await projectLink(pico, '');
  expect(await projectFromHash(link)).toEqual(pico);
  const kept = { project: pico, name: 'starter', example: 'starter', edited: false };
  expect(keptFromJson(keptToJson(kept))).toEqual(kept);
});

test('a page address without a project in it opens nothing', async () => {
  expect(await projectFromHash('')).toBeNull();
  expect(await projectFromHash('#section')).toBeNull();
});

test('a link cut short says so', async () => {
  const link = await projectLink(project, '');
  await expect(projectFromHash(link.slice(0, link.length / 2))).rejects.toThrow('cut short or damaged');
});

test('fields Enki doesn’t know are left out, and settings out of range are brought in', () => {
  const opened = projectFromJson(
    changed((json) => {
      json.extra = 'x';
      json.flowchart.loop[2].note = 'x';
      json.parts[2].value = 5000;
      json.parts[3].variant = 'rainbow';
      json.parts[0].script = 'x';
    }),
  );
  expect(opened).not.toHaveProperty('extra');
  expect(opened.flowchart.loop[2]).toEqual(project.flowchart.loop[2]);
  expect(opened.parts[2].value).toBe(1023);
  expect(opened.parts[3]).not.toHaveProperty('variant');
  expect(opened.parts[0]).toEqual(project.parts[0]);
});

test('a project from before pins could be unwired opens', () => {
  expect(projectFromJson(changed((json) => (json.enki = 1)))).toEqual(project);
});

// Roadmap week 48.
test('a project from before programs had files of their own opens with none', () => {
  const before = changed((json) => {
    json.enki = 2;
    delete json.files;
  });
  expect(projectFromJson(before)).toEqual({ ...project, files: {} });
});

test('a part’s position on the canvas is kept in whole pixels, and left out if it isn’t one', () => {
  const opened = projectFromJson(
    changed((json) => {
      json.parts[0].at = { x: 12.6, y: -3e9 };
      json.parts[1].at = { x: '5', y: 0 };
      json.parts[2].at = [1, 2];
    }),
  );
  expect(opened.parts[0].at).toEqual({ x: 13, y: -100_000 });
  expect(opened.parts[1]).not.toHaveProperty('at');
  expect(opened.parts[2]).not.toHaveProperty('at');
});

// Roadmap week 54.
test('a wire’s bends and colour are kept, and those that aren’t a wired pin’s, a position or a colour are left out', () => {
  const wires = {
    a: { bends: [{ x: 10, y: -20.4 }, { x: 30, y: -20 }], colour: 'blue' },
    b: { colour: 'blue' },
  };
  const opened = projectFromJson(
    changed((json) => {
      json.parts[3].wires = wires;
      // Not wired, then a bend that isn't a position and a colour Enki doesn't know, then nothing left.
      json.parts[0].wires = { cathode: { colour: 'red' }, pin: { bends: [{ x: 1, y: 2 }, 'here'], colour: 'pink' } };
      json.parts[1].wires = { pin: { bends: Array.from({ length: 60 }, (_, x) => ({ x, y: 0 })) } };
      json.parts[2].wires = 'bent';
    }),
  );
  expect(opened.parts[3].wires).toEqual({ a: { bends: [{ x: 10, y: -20 }, { x: 30, y: -20 }], colour: 'blue' }, b: { colour: 'blue' } });
  expect(opened.parts[0]).not.toHaveProperty('wires');
  expect(opened.parts[1].wires?.pin.bends).toHaveLength(50);
  expect(opened.parts[2]).not.toHaveProperty('wires');
});

test('an LCD keeps the pins of its wiring: none on I2C, and six wired to pins', () => {
  const onI2c = projectFromJson(changed((json) => (json.parts[4].variant = '0x3F')));
  expect(onI2c.parts[4]).toEqual({ id: 'l', kind: 'lcd', name: 'screen', pins: {}, variant: '0x3F' });
  // Pins left out aren't wired.
  expect(projectFromJson(changed((json) => delete json.parts[4].pins.d7)).parts[4].pins).not.toHaveProperty('d7');
});

test('what isn’t a project, or is damaged, says what’s wrong', () => {
  expect(() => projectFromJson('<html>')).toThrow('This isn’t an Enki project.');
  expect(() => projectFromJson('{"board": "uno"}')).toThrow('This isn’t an Enki project.');
  const problems: [(json: Record<string, any>) => void, string][] = [
    [(json) => (json.enki = 4), 'saved by a newer version of Enki'],
    [(json) => (json.board = 'esp32'), 'Enki doesn’t know the board “esp32”'],
    [(json) => (json.flowchart.loop[0].type = 'goto'), 'Enki doesn’t know the block “goto”'],
    [(json) => (json.flowchart.loop[1].id = 'w'), 'two blocks have the same id'],
    [(json) => (json.flowchart.loop[0].body[1].then = null), 'blocks are missing'],
    [(json) => (json.flowchart.variables[0].type = 'text'), 'Enki doesn’t know the variable type “text”'],
    [(json) => (json.parts[1].kind = 'laser'), 'Enki doesn’t know the part “laser”'],
    [(json) => (json.parts[1].pins = { pin: 2 }), 'a part’s pins isn’t text'],
    [(json) => (json.parts[1].id = 'led'), 'two parts have the same id'],
    [(json) => (json.code.arduino = 42), 'a program isn’t text'],
    [(json) => (json.files = []), 'the files is missing'],
    [(json) => (json.files.arduino = { 'tunes.h': '' }), 'a program’s files are missing'],
    [(json) => (json.files.arduino[0].text = null), 'a file isn’t text'],
    [(json) => (json.files.arduino[0].name = '../../tunes.h'), 'a file’s name won’t do (A file’s name is letters'],
    [(json) => (json.files.arduino[1].name = 'Tunes.h'), 'There’s already a file called Tunes.h'],
    // A PIC program's files are C.
    [(json) => (json.files.pic16f877a[0].name = 'motor.cpp'), 'motor.cpp needs to end in .c or .h'],
    [(json) => (json.files.arduino = Array(17).fill({ name: 'a.h', text: '' })), 'a program has more than 16 files'],
  ];
  for (const [change, message] of problems) expect(() => projectFromJson(changed(change)), message).toThrow(message);
});

test('blocks nested too deeply to be real aren’t read', () => {
  let loop: unknown[] = [];
  for (let i = 0; i < 60; i++) loop = [{ id: `b${i}`, type: 'while', condition: 'true', body: loop }];
  expect(() => projectFromJson(changed((json) => (json.flowchart.loop = loop)))).toThrow('nested too deeply');
});

test('a kept project reads back with its name and example; one kept without them reads as edited', () => {
  const kept = { project, name: 'Dimmer (flowchart)', example: 'dimmer', edited: false };
  expect(keptFromJson(keptToJson(kept))).toEqual(kept);
  // A kept project is a project file with more fields, so it opens as one too.
  expect(projectFromJson(keptToJson(kept))).toEqual(project);
  expect(keptFromJson(projectToJson(project))).toEqual({ project, name: 'project', example: null, edited: true });
});

const eepromSizes = (board: keyof typeof BOARDS) => BOARDS[board].eepromBytes;

test('each board’s EEPROM reads back as it was kept, and only at its own size', () => {
  const uno = new Uint8Array(1024).fill(0xff);
  uno[0] = 7;
  const pic = new Uint8Array(256).map((_, i) => i);
  const eeproms = new Map([
    ['uno', uno],
    ['pic16f877a', pic],
  ] as const);
  expect(eepromsFromJson(eepromsToJson(eeproms), eepromSizes)).toEqual(eeproms);

  const json = JSON.parse(eepromsToJson(eeproms));
  // A Mega's EEPROM is 4 KB, so the Uno's doesn't do for it; the Pico has none; a laser isn't a board.
  const wrong = { mega: json.uno, pico: json.uno, laser: json.uno, nano: 'not base64!', leonardo: 42 };
  expect(eepromsFromJson(JSON.stringify(wrong), eepromSizes)).toEqual(new Map());
  expect(eepromsFromJson('[]', eepromSizes)).toEqual(new Map());
});

test('the browser keeps the EEPROMs, and forgets them when there are none', () => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  try {
    const eeproms = new Map([['uno', new Uint8Array(1024).fill(3)]] as const);
    keepEeproms(eeproms);
    expect(keptEeproms(eepromSizes)).toEqual(eeproms);
    keepEeproms(new Map());
    expect(stored.size).toBe(0);
    expect(keptEeproms(eepromSizes)).toEqual(new Map());
  } finally {
    vi.unstubAllGlobals();
  }
});

test('a count a program keeps in EEPROM goes on from where it was after the EEPROMs are kept and read back', () => {
  /** Runs firmware/eeprom-check on an Uno with `eeprom`, which adds 1 to the count at address 0. */
  function run(eeprom: Uint8Array) {
    const board = BOARDS.uno.create(eepromCheckHex, undefined, eeprom);
    for (let ran = 0; ran < 0.1 && !board.isHigh('13'); ran += 0.001) board.run(0.001);
    return eeprom;
  }
  // An erased byte is 0xFF, so the first count is 0.
  const before = run(erasedEeprom(1024));
  expect(before[0]).toBe(0);
  // As after a reload.
  const kept = eepromsFromJson(eepromsToJson(new Map([['uno', before]])), eepromSizes).get('uno');
  expect(kept && run(kept)[0]).toBe(1);
});

// Roadmap week 73: files and links carry each board's EEPROM as its programs left it.
test('a file and a link carry each board’s EEPROM that its programs wrote to, up to its last written byte', async () => {
  const uno = erasedEeprom(1024);
  uno[0] = 7;
  const pic = erasedEeprom(256);
  pic.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const written = new Map([
    ['uno', uno],
    ['pic16f877a', pic],
  ] as const);
  // A board whose program wrote nothing, or only what erased bytes read, is left out.
  const withEeproms: Project = { ...project, eeproms: new Map([...written, ['mega', erasedEeprom(4096)]]) };
  const json = JSON.parse(projectToJson(withEeproms));
  expect(json.eeprom).toEqual({ uno: 'Bw==', pic16f877a: 'AQIDBAUGBwgJCg==' });
  expect(projectFromJson(projectToJson(withEeproms))).toEqual({ ...project, eeproms: written });
  const link = await projectLink(withEeproms, 'https://enki.example/');
  expect(await projectFromHash(link.slice(link.indexOf('#')))).toEqual({ ...project, eeproms: written });
  // A project whose EEPROMs are all erased is as it was before files held them.
  expect(projectToJson({ ...project, eeproms: new Map([['uno', erasedEeprom(1024)]]) })).toBe(projectToJson(project));
});

test('the EEPROMs in a file are read only at each board’s own size', () => {
  const withEeprom = (eeprom: unknown) => changed((json) => (json.eeprom = eeprom));
  const bytes = (count: number) => btoa('\x01'.repeat(count));
  // A Mega's EEPROM is 4 KB; the Pico has none, and a laser isn't a board, so theirs are left out.
  const read = projectFromJson(withEeprom({ mega: bytes(4096), pico: bytes(1), laser: bytes(1) })).eeproms;
  expect([...(read ?? new Map()).keys()]).toEqual(['mega']);
  const damaged = (what: string) => `This project is damaged: ${what}.`;
  expect(() => projectFromJson(withEeprom({ uno: bytes(1025) }))).toThrow(damaged('the EEPROM of the Arduino Uno holds more than its 1024 bytes'));
  expect(() => projectFromJson(withEeprom({ uno: 'not base64!' }))).toThrow(damaged('the EEPROM of the Arduino Uno isn’t bytes in base64'));
  expect(() => projectFromJson(withEeprom({ uno: 42 }))).toThrow(damaged('an EEPROM isn’t text'));
  expect(() => projectFromJson(withEeprom('AQ=='))).toThrow(damaged('the EEPROM is missing'));
});

test('the copy the browser keeps leaves the EEPROMs to their own key', () => {
  const eeproms = new Map([['uno', new Uint8Array(1024).fill(3)]] as const);
  const json = JSON.parse(keptToJson({ project: { ...project, eeproms }, name: 'project', example: null, edited: true }));
  expect(json).not.toHaveProperty('eeprom');
  expect(json).not.toHaveProperty('eeproms');
});

test('a count a program keeps in EEPROM goes on from where it was in a saved file and a link', async () => {
  /** Runs firmware/eeprom-check on an Uno with `eeprom`, which adds 1 to the count at address 0. */
  function run(eeprom: Uint8Array) {
    const board = BOARDS.uno.create(eepromCheckHex, undefined, eeprom);
    for (let ran = 0; ran < 0.1 && !board.isHigh('13'); ran += 0.001) board.run(0.001);
    return eeprom;
  }
  const first = run(erasedEeprom(1024));
  expect(first[0]).toBe(0);
  const saved = projectFromJson(projectToJson({ ...project, board: 'uno', eeproms: new Map([['uno', first]]) }));
  const second = run(Uint8Array.from(saved.eeproms!.get('uno')!));
  expect(second[0]).toBe(1);
  const link = await projectLink({ ...project, board: 'uno', eeproms: new Map([['uno', second]]) }, 'https://enki.example/');
  const shared = await projectFromHash(link.slice(link.indexOf('#')));
  expect(run(Uint8Array.from(shared!.eeproms!.get('uno')!))[0]).toBe(2);
});
