import { expect, test } from 'vitest';
import { HidKeyboard, HidMouse, SCREEN, reportKinds } from './hid';

// The start of Arduino's Mouse and Keyboard report descriptors (Mouse.cpp, Keyboard.cpp), as a sketch with both sends.
const MOUSE = [0x05, 0x01, 0x09, 0x02, 0xa1, 0x01, 0x09, 0x01, 0xa1, 0x00, 0x85, 0x01, 0x05, 0x09, 0xc0, 0xc0];
const KEYBOARD = [0x05, 0x01, 0x09, 0x06, 0xa1, 0x01, 0x85, 0x02, 0x05, 0x07, 0x19, 0xe0, 0x29, 0xe7, 0xc0];

test('a report descriptor says which report IDs are a keyboard’s and which a mouse’s', () => {
  expect(reportKinds([...MOUSE, ...KEYBOARD])).toEqual(
    new Map([
      [1, 'mouse'],
      [2, 'keyboard'],
    ]),
  );
  // A gamepad's reports aren't read.
  expect(reportKinds([0x05, 0x01, 0x09, 0x05, 0xa1, 0x01, 0x85, 0x03, 0xc0])).toEqual(new Map());
});

const LEFT_CTRL = 0x01;
const LEFT_SHIFT = 0x02;
const LEFT_ALT = 0x04;
const A = 0x04;
const C = 0x06;
const ONE = 0x1e;
const ENTER = 0x28;
const BACKSPACE = 0x2a;
const CAPS_LOCK = 0x39;
const UP = 0x52;

/** Presses then releases a key, as Keyboard.write does. */
function tap(keyboard: HidKeyboard, key: number, modifiers = 0, seconds = 0) {
  keyboard.report([modifiers, 0, key, 0, 0, 0, 0, 0], seconds);
  keyboard.report([modifiers, 0, 0, 0, 0, 0, 0, 0], seconds);
}

test('keys type on a US layout: Shift, Caps Lock, Enter and Backspace', () => {
  const keyboard = new HidKeyboard();
  tap(keyboard, A + 7, LEFT_SHIFT); // H
  tap(keyboard, A + 8); // i
  tap(keyboard, ONE, LEFT_SHIFT); // !
  tap(keyboard, ENTER);
  tap(keyboard, CAPS_LOCK);
  tap(keyboard, A);
  tap(keyboard, A, LEFT_SHIFT);
  tap(keyboard, ONE);
  tap(keyboard, BACKSPACE);
  expect(keyboard.text).toBe('Hi!\nAa');
  expect(keyboard.lastKey).toBe('');
});

test('shortcuts and keys that type nothing show as the last key, and type nothing', () => {
  const keyboard = new HidKeyboard();
  tap(keyboard, C, LEFT_CTRL);
  expect(keyboard.lastKey).toBe('Ctrl+C');
  tap(keyboard, UP, LEFT_SHIFT);
  expect(keyboard.lastKey).toBe('Shift+Up arrow');
  // Ctrl and Alt held, then Delete pressed, as Keyboard.press makes it.
  keyboard.report([LEFT_CTRL, 0, 0, 0, 0, 0, 0, 0], 0);
  keyboard.report([LEFT_CTRL | LEFT_ALT, 0, 0, 0, 0, 0, 0, 0], 0);
  keyboard.report([LEFT_CTRL | LEFT_ALT, 0, 0x4c, 0, 0, 0, 0, 0], 0);
  expect(keyboard.lastKey).toBe('Ctrl+Alt+Delete');
  expect(keyboard.text).toBe('');
  keyboard.clear();
  expect(keyboard.lastKey).toBe('');
});

test('a key held repeats after half a second, 30 times a second, until it’s released', () => {
  const keyboard = new HidKeyboard();
  keyboard.report([0, 0, A, 0, 0, 0, 0, 0], 1);
  keyboard.tick(1.49);
  expect(keyboard.text).toBe('a');
  keyboard.tick(1.5);
  expect(keyboard.text).toBe('aa');
  // Shift pressed while it's held: it repeats in capitals.
  keyboard.report([LEFT_SHIFT, 0, A, 0, 0, 0, 0, 0], 1.51);
  keyboard.tick(1.61);
  expect(keyboard.text).toBe('aaAAA');
  keyboard.report([0, 0, 0, 0, 0, 0, 0, 0], 1.61);
  keyboard.tick(3);
  expect(keyboard.text).toBe('aaAAA');
});

test('a second key pressed while one is held types once, then repeats instead of the first', () => {
  const keyboard = new HidKeyboard();
  keyboard.report([0, 0, A, 0, 0, 0, 0, 0], 0);
  keyboard.report([0, 0, A, A + 1, 0, 0, 0, 0], 0.1);
  // Too many keys at once: the keyboard reports an error in every slot, which types nothing.
  keyboard.report([0, 0, 1, 1, 1, 1, 1, 1], 0.2);
  keyboard.report([0, 0, A, A + 1, 0, 0, 0, 0], 0.3);
  expect(keyboard.text).toBe('abab');
  keyboard.tick(0.8);
  expect(keyboard.text).toBe('ababb');
});

test('the mouse moves the pointer, which stops at the screen’s edges, and its clicks are marked', () => {
  const mouse = new HidMouse();
  expect([mouse.x, mouse.y]).toEqual([SCREEN.width / 2, SCREEN.height / 2]);
  // x and y are signed: 0x9c is -100.
  mouse.report([0, 0x9c, 20, 0]);
  expect([mouse.x, mouse.y]).toEqual([SCREEN.width / 2 - 100, SCREEN.height / 2 + 20]);
  mouse.report([1, 0, 0, 0]);
  mouse.report([0, 0, 0, 0xff]);
  for (let i = 0; i < 10; i++) mouse.report([0, 127, 127, 0]);
  expect([mouse.x, mouse.y]).toEqual([SCREEN.width - 1, SCREEN.height - 1]);
  mouse.report([2 | 4, 0, 0, 0]);
  expect(mouse.clicks).toEqual([
    { x: SCREEN.width / 2 - 100, y: SCREEN.height / 2 + 20, button: 1 },
    { x: SCREEN.width - 1, y: SCREEN.height - 1, button: 2 },
    { x: SCREEN.width - 1, y: SCREEN.height - 1, button: 4 },
  ]);
  expect(mouse.wheel).toBe(-1);
  expect(mouse.buttons).toBe(6);
});
