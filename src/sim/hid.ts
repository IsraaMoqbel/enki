// What the computer at the other end of a board's USB cable makes of a keyboard's and a mouse's reports (HID), as an
// operating system does with a US keyboard layout (the one Arduino's Keyboard library uses unless told otherwise): the
// text typed, and where the pointer is.

/** The kinds of device a report can come from that the computer reads. */
export type ReportKind = 'keyboard' | 'mouse';

// HID 1.11 (6.2.2): a short item's first byte holds its tag, type and size. Usage pages and usages from HID Usage
// Tables 1.12.
const MAIN = 0;
const GLOBAL = 1;
const LOCAL = 2;
const COLLECTION = 0xa;
const END_COLLECTION = 0xc;
const USAGE_PAGE = 0;
const REPORT_ID = 8;
const USAGE = 0;
const APPLICATION = 1;
const GENERIC_DESKTOP = 0x01;
const MOUSE = 0x02;
const KEYBOARD = 0x06;
const KINDS: Record<number, ReportKind> = {
  [(GENERIC_DESKTOP << 16) | KEYBOARD]: 'keyboard',
  [(GENERIC_DESKTOP << 16) | MOUSE]: 'mouse',
};

/**
 * Which report IDs are a keyboard's and which a mouse's, from a report descriptor: each report ID belongs to the
 * application collection it's in. Arduino's Keyboard and Mouse libraries give their reports IDs 2 and 1.
 */
export function reportKinds(descriptor: readonly number[]): Map<number, ReportKind> {
  const kinds = new Map<number, ReportKind>();
  let usagePage = 0;
  let usage = 0;
  let depth = 0;
  let application = 0;
  for (let at = 0; at < descriptor.length; ) {
    const prefix = descriptor[at];
    // A long item: its size is in the next byte.
    if (prefix === 0xfe) {
      at += 3 + (descriptor[at + 1] ?? 0);
      continue;
    }
    const size = [0, 1, 2, 4][prefix & 0x03];
    let value = 0;
    for (let i = 0; i < size; i++) value |= (descriptor[at + 1 + i] ?? 0) << (8 * i);
    at += 1 + size;
    const type = (prefix >> 2) & 0x03;
    const tag = prefix >> 4;
    if (type === GLOBAL && tag === USAGE_PAGE) usagePage = value;
    else if (type === GLOBAL && tag === REPORT_ID) {
      const kind = KINDS[application];
      if (kind) kinds.set(value, kind);
    } else if (type === LOCAL && tag === USAGE) usage = size === 4 ? value : (usagePage << 16) | value;
    else if (type === MAIN) {
      if (tag === COLLECTION) {
        if (depth === 0 && value === APPLICATION) application = usage;
        depth++;
      } else if (tag === END_COLLECTION) depth = Math.max(0, depth - 1);
      // A main item uses up the local items before it.
      usage = 0;
    }
  }
  return kinds;
}

// A key held this long starts repeating, this often, as a computer's keyboard settings usually have it.
const REPEAT_DELAY = 0.5;
const REPEAT_INTERVAL = 1 / 30;
// The text keeps this many of the newest characters, as the serial monitor does.
const TEXT_KEEP = 20_000;

// Keyboard usages (HID Usage Tables 1.12, chapter 10). Below 4 are errors, such as too many keys held.
const FIRST_KEY = 0x04;
const ENTER = 0x28;
const BACKSPACE = 0x2a;
const CAPS_LOCK = 0x39;
const KEYPAD_ENTER = 0x58;
// What each key types on a US layout, then with Shift. Letters are typed in capitals with Shift or Caps Lock (not
// both). The keypad types digits, as with Num Lock on.
const CHARACTERS: Record<number, string> = {
  0x1e: '1!',
  0x1f: '2@',
  0x20: '3#',
  0x21: '4$',
  0x22: '5%',
  0x23: '6^',
  0x24: '7&',
  0x25: '8*',
  0x26: '9(',
  0x27: '0)',
  0x2b: '\t\t',
  0x2c: '  ',
  0x2d: '-_',
  0x2e: '=+',
  0x2f: '[{',
  0x30: ']}',
  0x31: '\\|',
  0x33: ';:',
  0x34: '\'"',
  0x35: '`~',
  0x36: ',<',
  0x37: '.>',
  0x38: '/?',
  0x54: '//',
  0x55: '**',
  0x56: '--',
  0x57: '++',
  0x59: '11',
  0x5a: '22',
  0x5b: '33',
  0x5c: '44',
  0x5d: '55',
  0x5e: '66',
  0x5f: '77',
  0x60: '88',
  0x61: '99',
  0x62: '00',
  0x63: '..',
  0x64: '\\|',
};
// Names for keys that type nothing, and for keys in a shortcut.
const KEY_NAMES: Record<number, string> = {
  [ENTER]: 'Enter',
  0x29: 'Esc',
  [BACKSPACE]: 'Backspace',
  0x2b: 'Tab',
  0x2c: 'Space',
  0x46: 'Print Screen',
  0x47: 'Scroll Lock',
  0x48: 'Pause',
  0x49: 'Insert',
  0x4a: 'Home',
  0x4b: 'Page Up',
  0x4c: 'Delete',
  0x4d: 'End',
  0x4e: 'Page Down',
  0x4f: 'Right arrow',
  0x50: 'Left arrow',
  0x51: 'Down arrow',
  0x52: 'Up arrow',
  0x53: 'Num Lock',
  [KEYPAD_ENTER]: 'Enter',
  0x65: 'Menu',
};
for (let key = 0; key < 12; key++) {
  KEY_NAMES[0x3a + key] = `F${key + 1}`;
  KEY_NAMES[0x68 + key] = `F${key + 13}`;
}
// The modifier byte's bits: left Ctrl, Shift, Alt and GUI, then the right ones.
const CTRL = 0x11;
const SHIFT = 0x22;
const ALT = 0x44;
const GUI = 0x88;

function isLetter(usage: number) {
  return usage >= FIRST_KEY && usage < FIRST_KEY + 26;
}

function keyName(usage: number): string {
  if (isLetter(usage)) return String.fromCharCode(65 + usage - FIRST_KEY);
  return KEY_NAMES[usage] ?? CHARACTERS[usage]?.[0] ?? `Key ${usage.toString(16).padStart(2, '0')}`;
}

/** The text a keyboard types, from its reports: a modifier byte, a reserved byte, then the keys held (up to six). */
export class HidKeyboard {
  /** What's been typed: Enter starts a line, and Backspace deletes the last character. */
  text = '';
  /** The last key or shortcut that typed nothing, such as "Ctrl+Alt+Delete" or "Up arrow", or '' if none yet. */
  lastKey = '';
  private capsLock = false;
  private held: number[] = [];
  private repeating: { usage: number; modifiers: number; at: number } | null = null;

  /** Takes a report the board sent at `seconds` of chip time. */
  report(data: readonly number[], seconds: number) {
    const modifiers = data[0] ?? 0;
    const keys = data.slice(2, 8).filter((usage) => usage >= FIRST_KEY);
    const pressed = keys.filter((usage) => !this.held.includes(usage));
    this.held = keys;
    for (const usage of pressed) this.press(usage, modifiers);
    const last = pressed.at(-1);
    // The key pressed last repeats while it's held, with the modifiers held now. Caps Lock doesn't.
    if (last !== undefined) {
      this.repeating = last === CAPS_LOCK ? null : { usage: last, modifiers, at: seconds + REPEAT_DELAY };
    } else if (this.repeating && keys.includes(this.repeating.usage)) this.repeating.modifiers = modifiers;
    else this.repeating = null;
  }

  /** Repeats a key held down, as the computer does once `seconds` of chip time have passed. */
  tick(seconds: number) {
    while (this.repeating && seconds >= this.repeating.at) {
      this.press(this.repeating.usage, this.repeating.modifiers);
      this.repeating.at += REPEAT_INTERVAL;
    }
  }

  clear() {
    this.text = '';
    this.lastKey = '';
  }

  private press(usage: number, modifiers: number) {
    if (usage === CAPS_LOCK) {
      this.capsLock = !this.capsLock;
      return;
    }
    const shift = (modifiers & SHIFT) !== 0;
    const character = isLetter(usage)
      ? String.fromCharCode((shift !== this.capsLock ? 65 : 97) + usage - FIRST_KEY)
      : CHARACTERS[usage]?.[shift ? 1 : 0];
    const typing = usage === ENTER || usage === KEYPAD_ENTER || usage === BACKSPACE || character !== undefined;
    if (!typing || modifiers & (CTRL | ALT | GUI)) {
      const held = [
        [CTRL, 'Ctrl'],
        [SHIFT, 'Shift'],
        [ALT, 'Alt'],
        [GUI, 'GUI'],
      ] as const;
      this.lastKey = [...held.filter(([bits]) => modifiers & bits).map(([, name]) => name), keyName(usage)].join('+');
    } else if (usage === BACKSPACE) this.text = this.text.slice(0, -1);
    else this.text = (this.text + (character ?? '\n')).slice(-TEXT_KEEP);
  }
}

/** The computer's screen, in pixels: the mouse moves the pointer a pixel for each step it reports. */
export const SCREEN = { width: 640, height: 360 };
// How many clicks the screen keeps a mark of.
const CLICKS_KEPT = 5;

/** A click: where the pointer was, and the button (1 left, 2 right, 4 middle). */
export interface Click {
  x: number;
  y: number;
  button: number;
}

/** The pointer a mouse moves, from its reports: the buttons held, then how far it moved in x, y and the wheel. */
export class HidMouse {
  /** The pointer, from the screen's top left. It starts in the middle, and stops at the edges. */
  x = SCREEN.width / 2;
  y = SCREEN.height / 2;
  /** The buttons held: 1 left, 2 right, 4 middle. */
  buttons = 0;
  /** How far the wheel has turned, in notches; up (away from you) is positive. */
  wheel = 0;
  /** The latest clicks, oldest first. */
  clicks: Click[] = [];

  report(data: readonly number[]) {
    const signed = (byte = 0) => (byte << 24) >> 24;
    const buttons = data[0] ?? 0;
    this.x = Math.min(Math.max(this.x + signed(data[1]), 0), SCREEN.width - 1);
    this.y = Math.min(Math.max(this.y + signed(data[2]), 0), SCREEN.height - 1);
    this.wheel += signed(data[3]);
    for (const button of [1, 2, 4]) {
      if (buttons & button && !(this.buttons & button)) this.clicks.push({ x: this.x, y: this.y, button });
    }
    this.clicks = this.clicks.slice(-CLICKS_KEPT);
    this.buttons = buttons;
  }
}
