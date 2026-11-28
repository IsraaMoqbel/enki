import { BOARD_IDS, PIC_CLOCK_HZ, type BoardId } from '../shared/compileApi';
import { MAX_FILES, programFilesProblem, type ProgramFile, type ProgramLanguage } from '../shared/programFiles';
import type { Block, Flowchart, Variable } from './flowchart/model';
import { PART_TYPES, partPins } from './parts/partTypes';
import { WIRE_COLOURS } from './parts/types';
import type { PartConfig, PartKind, Point, WireColour, WireLook } from './parts/types';
import type { PinName } from './sim/board';
import { BOARDS } from './sim/boards';
import { ERASED, erasedEeprom } from './sim/eeprom';

// A project as a file (Save and Open) and as a link (Share). Both hold the same JSON; a link carries it compressed
// after #project=, and browsers don't send what's after # to any server. Files and links can come from anyone, so
// reading one checks every field and keeps only the fields Enki knows.

/** Everything the user made. */
export interface Project {
  board: BoardId;
  /** The tab that was open. */
  view: 'code' | 'flowchart';
  flowchart: Flowchart;
  parts: PartConfig[];
  /** The Code tab's program for the Arduino boards ("arduino"), and for each PIC chip and the Pico, by board id. */
  code: Record<string, string>;
  /** The files of the user's own beside each of those programs, by the same keys, in the order their tabs show. */
  files: Record<string, ProgramFile[]>;
  /**
   * Each board's data EEPROM, as its programs left it: in files and links, for each board whose programs have written
   * to it. The copy the browser keeps has them apart (keepEeproms). Left out, every board's starts erased.
   */
  eeproms?: ReadonlyMap<BoardId, Uint8Array>;
}

/**
 * The project format's version, saved in the "enki" field. A change that older Enki can't read increases it: in 2, a
 * part's pins can be unwired; in 3, a program can have files of its own beside it, which older Enki would lose. The
 * boards' EEPROMs ("eeprom") came later in 3: older Enki leaves them out, and its boards start erased, as they always had.
 */
const VERSION = 3;
export const PROJECT_EXTENSION = '.enki';
/** Files and links bigger than this aren't read: a project is a few kilobytes. */
export const MAX_PROJECT_BYTES = 2_000_000;
const LINK_PREFIX = '#project=';
// Deeper nesting than this isn't something people build, and reading it could overflow the stack.
const MAX_DEPTH = 50;
const CODE_KEYS = ['arduino', ...Object.keys(PIC_CLOCK_HZ), 'pico'];

/** What the Code tab's program under `key` (Project.code) is written in. */
export function codeLanguage(key: string): ProgramLanguage {
  return key === 'arduino' ? 'arduino' : key === 'pico' ? 'python' : 'c';
}
/** How far from the board a part can be on the canvas, in each direction. */
const FARTHEST = 100_000;
/** The most bends a wire keeps: more than anyone shapes by hand. */
const MAX_BENDS = 50;

export function projectToJson({ eeproms, ...project }: Project): string {
  const eeprom = eeproms && writtenEeproms(eeproms);
  return JSON.stringify({ enki: VERSION, ...project, ...(eeprom && { eeprom }) });
}

/**
 * Each board's EEPROM that its programs have written to, in base64 up to its last byte that isn't erased, as an
 * EEPROM is mostly erased and the rest of it reads back so. None if no board's has been written to.
 */
function writtenEeproms(eeproms: ReadonlyMap<BoardId, Uint8Array>): Record<string, string> | undefined {
  const written: [BoardId, string][] = [];
  for (const board of BOARD_IDS) {
    const bytes = eeproms.get(board);
    let end = bytes?.length ?? 0;
    while (end > 0 && bytes![end - 1] === ERASED) end--;
    if (end) written.push([board, toBase64(bytes!.subarray(0, end))]);
  }
  return written.length ? Object.fromEntries(written) : undefined;
}

/** Each board's EEPROM in a file or a link (writtenEeproms), at its own size. Boards Enki doesn't have are left out. */
function readEeproms(value: unknown): Map<BoardId, Uint8Array> {
  const eeproms = new Map<BoardId, Uint8Array>();
  // Projects whose programs wrote to no EEPROM, and those saved before files held them, have none.
  if (value === undefined) return eeproms;
  const written = record(value, 'the EEPROM');
  for (const board of BOARD_IDS) {
    const size = BOARDS[board].eepromBytes;
    if (!size || !(board in written)) continue;
    const text = string(written[board], 'an EEPROM');
    const name = `the EEPROM of the ${BOARDS[board].name}`;
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(text);
    } catch {
      damaged(`${name} isn’t bytes in base64`);
    }
    if (bytes.length > size) damaged(`${name} holds more than its ${size} bytes`);
    const eeprom = erasedEeprom(size);
    eeprom.set(bytes);
    eeproms.set(board, eeprom);
  }
  return eeproms;
}

/** Reads a project saved by projectToJson. Throws an Error that says what's wrong. */
export function projectFromJson(text: string): Project {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('This isn’t an Enki project.');
  }
  if (!isRecord(value) || typeof value.enki !== 'number') throw new Error('This isn’t an Enki project.');
  if (value.enki > VERSION) throw new Error('This project was saved by a newer version of Enki.');

  const blockIds = new Set<string>();
  const flowchart = record(value.flowchart, 'the flowchart');
  const parts = list(value.parts, 'the parts').map(readPart);
  if (new Set(parts.map((part) => part.id)).size < parts.length) damaged('two parts have the same id');
  const code = record(value.code, 'the code');
  // Projects saved before version 3 have none.
  const files = value.files === undefined ? {} : record(value.files, 'the files');
  const eeproms = readEeproms(value.eeprom);
  return {
    board: oneOf(value.board, BOARD_IDS, 'the board'),
    view: oneOf(value.view, ['code', 'flowchart'] as const, 'the open tab'),
    flowchart: {
      variables: list(flowchart.variables, 'the variables').map(readVariable),
      setup: readBlocks(flowchart.setup, blockIds, 0),
      loop: readBlocks(flowchart.loop, blockIds, 0),
    },
    parts,
    code: Object.fromEntries(CODE_KEYS.filter((key) => key in code).map((key) => [key, string(code[key], 'a program')])),
    files: Object.fromEntries(CODE_KEYS.filter((key) => key in files).map((key) => [key, readFiles(files[key], key)])),
    ...(eeproms.size && { eeproms }),
  };
}

/** The files beside the program under `key`, each with only its name and text. */
function readFiles(value: unknown, key: string): ProgramFile[] {
  const items = list(value, 'a program’s files');
  if (items.length > MAX_FILES) damaged(`a program has more than ${MAX_FILES} files`);
  const files = items.map((item) => {
    const file = record(item, 'a file');
    return { name: string(file.name, 'a file’s name'), text: string(file.text, 'a file') };
  });
  const problem = programFilesProblem(files, codeLanguage(key));
  if (problem) damaged(`a file’s name won’t do (${problem.replace(/\.$/, '')})`);
  return files;
}

/** The project this browser keeps between visits, with what the app needs to show it as it was left. */
export interface KeptProject {
  project: Project;
  /** What Save calls its file. */
  name: string;
  /** The example it was opened from, if it was, and whether it has been changed since. */
  example: string | null;
  edited: boolean;
}

const KEPT_KEY = 'enki-project';

/**
 * A kept project as JSON: a project file's JSON with the kept fields added, which projectFromJson leaves out. The
 * boards' EEPROMs are kept apart (keepEeproms).
 */
export function keptToJson({ project, name, example, edited }: KeptProject): string {
  return JSON.stringify({ enki: VERSION, ...project, eeproms: undefined, name, example, edited });
}

/** Reads a project kept by keptToJson. Throws an Error that says what's wrong. */
export function keptFromJson(text: string): KeptProject {
  const project = projectFromJson(text);
  const value = JSON.parse(text) as Record<string, unknown>;
  return {
    project,
    name: typeof value.name === 'string' ? value.name : 'project',
    example: typeof value.example === 'string' ? value.example : null,
    edited: value.edited !== false,
  };
}

/** Keeps the project in this browser. Does nothing where the browser keeps nothing (some private windows). */
export function keepProject(kept: KeptProject): void {
  try {
    localStorage.setItem(KEPT_KEY, keptToJson(kept));
  } catch {
    // Not kept: storage is blocked or full.
  }
}

/** The project this browser kept, or null if it kept none or can't read it. */
export function keptProject(): KeptProject | null {
  try {
    const text = localStorage.getItem(KEPT_KEY);
    return text ? keptFromJson(text) : null;
  } catch {
    return null;
  }
}

// Each board's data EEPROM goes with the kept project, under a key of its own, as it changes while a program runs and
// the project doesn't. Files and links hold it in the project (Project.eeproms), as Save and Share make them once.
const EEPROM_KEY = 'enki-eeprom';

/** Each board's data EEPROM as JSON: its bytes in base64, by board id. */
export function eepromsToJson(eeproms: ReadonlyMap<BoardId, Uint8Array>): string {
  return JSON.stringify(Object.fromEntries([...eeproms].map(([board, bytes]) => [board, toBase64(bytes)])));
}

/**
 * Reads EEPROMs kept by eepromsToJson, keeping only those of a board that has `sizes(board)` bytes of EEPROM, and of
 * that many. Throws if it isn't JSON.
 */
export function eepromsFromJson(text: string, sizes: (board: BoardId) => number | undefined): Map<BoardId, Uint8Array> {
  const value: unknown = JSON.parse(text);
  const eeproms = new Map<BoardId, Uint8Array>();
  if (!isRecord(value)) return eeproms;
  for (const board of BOARD_IDS) {
    const bytes = value[board];
    if (typeof bytes !== 'string') continue;
    try {
      const eeprom = fromBase64(bytes);
      if (eeprom.length === sizes(board)) eeproms.set(board, eeprom);
    } catch {
      // Not base64: that board's EEPROM starts erased.
    }
  }
  return eeproms;
}

/** Keeps each board's EEPROM in this browser beside the project, or forgets them if there are none. */
export function keepEeproms(eeproms: ReadonlyMap<BoardId, Uint8Array>): void {
  try {
    if (eeproms.size) localStorage.setItem(EEPROM_KEY, eepromsToJson(eeproms));
    else localStorage.removeItem(EEPROM_KEY);
  } catch {
    // Not kept: storage is blocked or full.
  }
}

/** The EEPROMs this browser kept beside the project (as eepromsFromJson reads them), or none. */
export function keptEeproms(sizes: (board: BoardId) => number | undefined): Map<BoardId, Uint8Array> {
  try {
    const text = localStorage.getItem(EEPROM_KEY);
    return text ? eepromsFromJson(text, sizes) : new Map();
  } catch {
    return new Map();
  }
}

/** A link that opens `project`: `page` (this page's address) with the project after #project=. */
export async function projectLink(project: Project, page: string): Promise<string> {
  const json = new TextEncoder().encode(projectToJson(project));
  return `${page}${LINK_PREFIX}${toBase64Url(await pipe(json, new CompressionStream('deflate-raw')))}`;
}

/** The project in a page address's hash (location.hash), or null if it has none. Throws an Error if it can't be read. */
export async function projectFromHash(hash: string): Promise<Project | null> {
  if (!hash.startsWith(LINK_PREFIX)) return null;
  let json: Uint8Array;
  try {
    json = await pipe(fromBase64Url(hash.slice(LINK_PREFIX.length)), new DecompressionStream('deflate-raw'), MAX_PROJECT_BYTES);
  } catch {
    throw new Error('This link’s project is cut short or damaged. Ask for the link again.');
  }
  return projectFromJson(new TextDecoder().decode(json));
}

/** `bytes` through a compression or decompression stream. Throws past `limit` bytes of output. */
async function pipe(bytes: Uint8Array, transform: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const reader = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(transform).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Too big');
    }
    chunks.push(read.value);
  }
  const all = new Uint8Array(size);
  chunks.reduce((offset, chunk) => (all.set(chunk, offset), offset + chunk.length), 0);
  return all;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

/** Base64 with - and _ for + and /, and no padding, so it needs no escaping in a link. */
function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  return fromBase64(text.replace(/-/g, '+').replace(/_/g, '/'));
}

function damaged(what: string): never {
  throw new Error(`This project is damaged: ${what}.`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, what: string): Record<string, unknown> {
  return isRecord(value) ? value : damaged(`${what} is missing`);
}

function list(value: unknown, what: string): unknown[] {
  return Array.isArray(value) ? value : damaged(`${what} are missing`);
}

function string(value: unknown, what: string): string {
  return typeof value === 'string' ? value : damaged(`${what} isn’t text`);
}

function oneOf<T extends string>(value: unknown, options: readonly T[], what: string): T {
  return options.includes(value as T) ? (value as T) : damaged(`Enki doesn’t know ${what} “${String(value)}”`);
}

function strings(value: unknown, what: string): Record<string, string> {
  return Object.fromEntries(Object.entries(record(value, what)).map(([key, text]) => [key, string(text, what)]));
}

function readVariable(value: unknown): Variable {
  const variable = record(value, 'a variable');
  return {
    name: string(variable.name, 'a variable’s name'),
    type: oneOf(variable.type, ['whole', 'decimal', 'boolean'] as const, 'the variable type'),
    initial: string(variable.initial, 'a variable’s start value'),
  };
}

function readPart(value: unknown): PartConfig {
  const part = record(value, 'a part');
  const kind = oneOf(part.kind, Object.keys(PART_TYPES) as PartKind[], 'the part');
  const type = PART_TYPES[kind];
  const pins = strings(part.pins, 'a part’s pins');
  const variant = type.variants?.some((known) => known.id === part.variant) ? (part.variant as string) : undefined;
  const read: PartConfig = {
    id: string(part.id, 'a part’s id'),
    kind,
    name: string(part.name, 'a part’s name'),
    // A pin left out isn't wired.
    pins: Object.fromEntries(partPins({ kind, variant }).filter((pin) => pin.id in pins).map((pin) => [pin.id, pins[pin.id]])),
  };
  if (type.value && typeof part.value === 'number' && Number.isFinite(part.value)) {
    read.value = Math.min(Math.max(part.value, type.value.min), type.value.max);
  }
  if (variant !== undefined) read.variant = variant;
  const at = readPoint(part.at);
  if (at) read.at = at;
  const wires = readWires(part.wires, read.pins);
  if (wires) read.wires = wires;
  return read;
}

/**
 * The looks of a part's wires, for the pins that are wired (`pins`): bends that are positions, up to MAX_BENDS, and a
 * colour Enki knows. Anything else is left out, as is a look with nothing left.
 */
function readWires(value: unknown, pins: Record<string, PinName>): Record<string, WireLook> | undefined {
  if (!isRecord(value)) return undefined;
  const wires: Record<string, WireLook> = {};
  for (const [pinId, look] of Object.entries(value)) {
    if (!(pinId in pins) || !isRecord(look)) continue;
    const bends = Array.isArray(look.bends) ? look.bends.slice(0, MAX_BENDS).map(readPoint) : [];
    const read: WireLook = {};
    if (bends.length && bends.every((bend) => bend !== undefined)) read.bends = bends as Point[];
    if (WIRE_COLOURS.includes(look.colour as WireColour)) read.colour = look.colour as WireColour;
    if (read.bends || read.colour) wires[pinId] = read;
  }
  return Object.keys(wires).length ? wires : undefined;
}

/** A position on the canvas, in whole pixels no farther than FARTHEST, or undefined if `value` isn't one. */
function readPoint(value: unknown): Point | undefined {
  if (!isRecord(value) || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return undefined;
  const near = (n: number) => Math.round(Math.min(Math.max(n, -FARTHEST), FARTHEST));
  return { x: near(value.x as number), y: near(value.y as number) };
}

function readBlocks(value: unknown, ids: Set<string>, depth: number): Block[] {
  if (depth > MAX_DEPTH) damaged('blocks are nested too deeply');
  return list(value, 'blocks').map((item) => readBlock(item, ids, depth));
}

function readBlock(value: unknown, ids: Set<string>, depth: number): Block {
  const block = record(value, 'a block');
  const id = string(block.id, 'a block’s id');
  if (ids.has(id)) damaged('two blocks have the same id');
  ids.add(id);
  const text = (field: string) => string(block[field], `a block’s ${field}`);
  const inner = (field: string) => readBlocks(block[field], ids, depth + 1);
  switch (block.type) {
    case 'writePin':
      return { id, type: 'writePin', pin: text('pin'), level: oneOf(block.level, ['HIGH', 'LOW'] as const, 'the level') };
    case 'delay':
      return { id, type: 'delay', milliseconds: text('milliseconds') };
    case 'setVariable':
      return { id, type: 'setVariable', variable: text('variable'), value: text('value') };
    case 'if':
      return { id, type: 'if', condition: text('condition'), then: inner('then'), else: inner('else') };
    case 'repeat':
      return { id, type: 'repeat', times: text('times'), body: inner('body') };
    case 'while':
      return { id, type: 'while', condition: text('condition'), body: inner('body') };
    case 'partAction':
      return { id, type: 'partAction', partId: text('partId'), action: text('action'), settings: strings(block.settings, 'a block’s settings') };
    case 'print':
      return { id, type: 'print', text: text('text'), newLine: block.newLine !== false };
    default:
      return damaged(`Enki doesn’t know the block “${String(block.type)}”`);
  }
}
