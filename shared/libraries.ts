// The Arduino libraries sketches can use (roadmap week 49): those the compile server installs from Arduino's Library
// Manager, at these versions (server/Dockerfile's LIBRARIES, which a test keeps the same), and those that come with
// the board's core. The app lists them to include, and the server names them when a sketch includes a header none has.

import type { CompiledBoardId } from './compileApi';

export interface Library {
  /** As Arduino's Library Manager names it. */
  name: string;
  /** The version installed, or null for one that comes with the board's core. */
  version: string | null;
  /** What a sketch includes to use it. */
  includes: string[];
  /** What it's for. */
  about: string;
  /** How to use it. */
  docs: string;
  /** The boards it works on, if not every Arduino board. */
  boards?: readonly CompiledBoardId[];
  /** What Enki doesn't simulate of what it does, if anything. */
  note?: string;
}

const DOCS = 'https://docs.arduino.cc';

export const LIBRARIES: readonly Library[] = [
  {
    name: 'Servo',
    version: '1.3.0',
    includes: ['Servo.h'],
    about: 'Turns a servo to an angle.',
    docs: `${DOCS}/libraries/servo/`,
    // On the ATtiny85, sketches get ATTinyCore's own Servo library instead, as this one needs a 16-bit Timer1 (see
    // BOARD_LIBRARIES in server/compile.ts).
  },
  {
    name: 'LiquidCrystal',
    version: '1.0.7',
    includes: ['LiquidCrystal.h'],
    about: 'Shows text on an LCD wired to pins.',
    docs: `${DOCS}/libraries/liquidcrystal/`,
  },
  {
    name: 'LiquidCrystal I2C',
    version: '1.1.2',
    includes: ['LiquidCrystal_I2C.h'],
    about: 'Shows text on an LCD on I2C.',
    docs: `${DOCS}/libraries/liquidcrystal-i2c/`,
  },
  {
    name: 'Ultrasonic',
    version: '3.0.0',
    includes: ['Ultrasonic.h'],
    about: 'Measures distance with an ultrasonic sensor.',
    docs: `${DOCS}/libraries/ultrasonic/`,
  },
  {
    name: 'Bounce2',
    version: '2.71.0',
    includes: ['Bounce2.h'],
    about: 'Reads a button without the bounce of its contacts.',
    docs: `${DOCS}/libraries/bounce2/`,
  },
  {
    name: 'ezButton',
    version: '1.0.6',
    includes: ['ezButton.h'],
    about: 'Reads a button: pressed, released, and how many times.',
    docs: `${DOCS}/libraries/ezbutton/`,
  },
  {
    name: 'SevSeg',
    version: '3.7.0',
    includes: ['SevSeg.h'],
    about: 'Shows numbers on seven-segment displays.',
    docs: `${DOCS}/libraries/sevseg/`,
  },
  {
    name: 'LedControl',
    version: '1.0.6',
    includes: ['LedControl.h'],
    about: 'Lights an LED matrix, or seven-segment digits, on a MAX7219.',
    docs: `${DOCS}/libraries/ledcontrol/`,
  },
  {
    name: 'TimerOne',
    version: '1.1.1',
    includes: ['TimerOne.h'],
    about: 'Calls a function at a set interval with Timer1, or dims its pins at a set frequency.',
    docs: `${DOCS}/libraries/timerone/`,
  },
  {
    name: 'elapsedMillis',
    version: '1.0.6',
    includes: ['elapsedMillis.h'],
    about: 'Variables that count the milliseconds since they were set.',
    docs: `${DOCS}/libraries/elapsedmillis/`,
  },
  {
    name: 'Keyboard',
    version: '1.0.7',
    includes: ['Keyboard.h'],
    about: 'Types on the computer as a USB keyboard.',
    docs: `${DOCS}/libraries/keyboard/`,
    boards: ['leonardo'],
  },
  {
    name: 'Mouse',
    version: '1.0.1',
    includes: ['Mouse.h'],
    about: 'Moves the computer’s pointer as a USB mouse.',
    docs: `${DOCS}/libraries/mouse/`,
    boards: ['leonardo'],
  },
  {
    name: 'Wire',
    version: null,
    includes: ['Wire.h'],
    about: 'Talks to I2C devices.',
    docs: `${DOCS}/language-reference/en/functions/communication/wire/`,
  },
  {
    name: 'SPI',
    version: null,
    includes: ['SPI.h'],
    about: 'Talks to SPI devices.',
    docs: `${DOCS}/language-reference/en/functions/communication/SPI/`,
    note: 'The Leonardo’s SPI pins are on its ICSP header, which parts can’t be wired to.',
  },
  {
    name: 'SoftwareSerial',
    version: null,
    includes: ['SoftwareSerial.h'],
    about: 'A serial port on any two pins.',
    docs: `${DOCS}/learn/built-in-libraries/software-serial/`,
    note: 'The serial monitor shows each port the sketch declares, with its pins as numbers or names for them. RX needs a pin change interrupt.',
  },
  {
    name: 'EEPROM',
    version: null,
    includes: ['EEPROM.h'],
    about: 'Keeps bytes in the chip’s EEPROM, which holds them without power.',
    docs: `${DOCS}/learn/built-in-libraries/eeprom/`,
    note: 'Enki keeps what’s written while the project is open, through Stop and Run, but not after a reload.',
  },
];

/** The libraries a sketch for `board` can use. */
export function librariesFor(board: CompiledBoardId): Library[] {
  return LIBRARIES.filter((library) => !library.boards || library.boards.includes(board));
}

/** What server/Dockerfile's LIBRARIES installs: "name@version" for each library from the Library Manager. */
export function installed(): string[] {
  return LIBRARIES.filter((library) => library.version !== null).map((library) => `${library.name}@${library.version}`);
}
