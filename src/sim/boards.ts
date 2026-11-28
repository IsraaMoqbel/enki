import { PIC_CLOCK_HZ, type BoardId } from '../../shared/compileApi';
import { AvrBoard, avrPins, pinInfo, type AvrBoardSpec, type AvrPin } from './avr/avrBoard';
import { ATMEGA2560, ATMEGA328P, ATMEGA32U4, ATTINY85 } from './avr/chips';
import type { Board, PinInfo, PinName } from './board';
import { seededRandom } from './inputs';
import { PIC16F84A, PIC16F877A } from './pic/chips';
import { PicBoard, picPins } from './pic/picBoard';
import { loadPicHex } from './pic/picHex';
import { PIC18F4550 } from './pic18/chips';
import { Pic18Board, pic18f4550Pins } from './pic18/pic18Board';
import { loadPic18Hex } from './pic18/pic18Hex';
import { PICO_HEADER, PICO_I2C, PICO_LED, PICO_PINS, PicoBoard, picoFirmware } from './pico/picoBoard';

/** A timer that a library takes, and the PWM pins it dims. */
export interface TakenTimer {
  timer: number;
  pins: PinName[];
}

export interface BoardModel {
  id: BoardId;
  name: string;
  /** What its programs are written in: an Arduino sketch, C for SDCC (PIC chips), or MicroPython (the Pico). */
  language: 'arduino' | 'c' | 'python';
  pins: readonly PinInfo[];
  /** The pin of the board's own LED, on boards that have one: 13 on Arduino boards. */
  led?: PinName;
  /** The pins the I2C bus uses, on boards that have one. */
  i2c: { sda: PinName; scl: PinName } | null;
  /**
   * The serial port the serial monitor shows (Arduino's Serial): its pins, or 'usb' for one over USB that takes none,
   * as the Leonardo's. Null on boards without one the simulator reads. `inSoftware` is for the ATtiny85's, which
   * ATTinyCore does in software: it has its pins only while the program uses Serial, and the chip has only five, so
   * parts aren't kept off them.
   */
  serial: { tx: PinName; rx: PinName; inSoftware?: true } | 'usb' | null;
  /**
   * The pins of Arduino's Serial1, Serial2 and Serial3 on boards that have them, in that order. The serial monitor can
   * show any of them instead of Serial, as if wired to their pins.
   */
  moreSerial?: { tx: PinName; rx: PinName }[];
  /**
   * The pins SPI uses (SPI.transfer), on boards where parts can be wired to them: the ATtiny85's are its USI's DO, DI
   * and USCK. The Leonardo's are on its ICSP header, which isn't drawn, and the PICs' and the Pico's SPI isn't
   * simulated.
   */
  spi?: { mosi: PinName; miso: PinName; sck: PinName };
  /**
   * On Arduino boards, the timers that tone() and the Servo library take, while a tone plays or once a servo is
   * attached, and the PWM pins those timers dim, which analogWrite then doesn't.
   */
  timers?: { tone: TakenTimer; servo?: TakenTimer };
  /**
   * On boards where SoftwareSerial can receive on only some pins: those the Arduino core gives a pin change interrupt
   * (digitalPinToPCICR in its variant's pins_arduino.h), which its RX needs. Left out, it can on every pin.
   */
  softwareRx?: PinName[];
  /**
   * For a bare chip, or a board drawn as one (the Pico): its package and each physical pin's label, from pin 1. A label
   * that starts with a pin's name shows that pin's level.
   */
  chip?: { package: string; pins: string[] };
  /**
   * Bytes of data EEPROM, on chips that have it (all but the Pico's), which `create` can be given to keep what programs
   * write to it.
   */
  eepromBytes?: number;
  /**
   * Starts a simulated board running a compiled program, given as a HEX file: on the Pico, the file system MicroPython
   * runs main.py from (fileSystemHex in src/sim/pico/flash.ts). Its input pins with nothing connected and no pull-up float,
   * reading HIGH or LOW at random; `random` gives their voltages, the same ones each time unless the caller says. Its
   * data EEPROM, where it has one, is `eeprom` (eepromBytes long), which the program writes to, or else erased.
   */
  create(hex: string, random?: () => number, eeprom?: Uint8Array): Board;
}

// Pin codes follow the Arduino core's variants/*/pins_arduino.h (see avrPins for the format).
const ATMEGA328P_DIGITAL = 'D0 D1 D2 D3~ D4 D5~ D6~ D7 B0 B1~ B2~ B3~ B4 B5';
// tone() takes timer 2 and the Servo library timer 1, as on every ATmega328P.
const UNO_TIMERS: BoardModel['timers'] = { tone: { timer: 2, pins: ['3', '11'] }, servo: { timer: 1, pins: ['9', '10'] } };
const UNO_SPI: BoardModel['spi'] = { mosi: '11', miso: '12', sck: '13' };
const MEGA_DIGITAL =
  'E0 E1 E4~ E5~ G5~ E3~ H3~ H4~ H5~ H6~ B4~ B5~ B6~ B7~ J1 J0 H1 H0 D3 D2 D1 D0 ' +
  'A0 A1 A2 A3 A4 A5 A6 A7 C7 C6 C5 C4 C3 C2 C1 C0 D7 G2 G1 G0 L7 L6 L5~ L4~ L3~ L2 L1 L0 B3 B2 B1 B0';
// PWM on 3 and 11 is timer 0's, on 9 and 10 timer 1's, on 5 timer 3's, and on 6 and 13 timer 4's.
const LEONARDO_DIGITAL = 'D2 D3 D1 D0~ D4 C6~ D7~ E6 B4 B5~ B6~ B7~ D6 C7~';

/**
 * The Leonardo's pins. Its A6–A11 are digital pins 4, 6, 8, 9, 10 and 12 read as analog inputs (ADC8–ADC13), so those
 * pins are analog too, with those names in analogRead.
 */
function leonardoPins(): AvrPin[] {
  const shared: Record<string, [number, string]> = {
    4: [8, 'A6'],
    6: [10, 'A7'],
    8: [11, 'A8'],
    9: [12, 'A9'],
    10: [13, 'A10'],
    12: [9, 'A11'],
  };
  return avrPins(LEONARDO_DIGITAL, 'F7:7 F6:6 F5:5 F4:4 F1:1 F0:0').map((pin) => {
    const analog = shared[pin.name];
    return analog ? { ...pin, adcChannel: analog[0], analogCode: analog[1] } : pin;
  });
}

/**
 * A bare chip's pin, named by port and bit ("PB3"). `code` is how its Arduino core numbers it, and analog pins
 * give their ADC channel and analogRead name.
 */
function chipPin(name: string, code: string, extra: { pwm?: boolean; adc?: [number, string] } = {}): AvrPin {
  return {
    name,
    port: name[1],
    bit: Number(name[2]),
    pwm: extra.pwm ?? false,
    code,
    ...(extra.adc && { adcChannel: extra.adc[0], analogCode: extra.adc[1] }),
  };
}

function avrBoard(model: Omit<BoardModel, 'language' | 'pins' | 'create'>, spec: AvrBoardSpec): BoardModel {
  return {
    ...model,
    language: 'arduino',
    pins: spec.pins.map(pinInfo),
    eepromBytes: spec.chip.eeprom.bytes,
    create: (hex, random = seededRandom(1), eeprom) => new AvrBoard(spec, hex, random, eeprom),
  };
}

/** A bare ATmega328P on a breadboard, with a 16 MHz crystal on PB6 and PB7 or on its internal 8 MHz oscillator. */
function bareAtmega328p(id: BoardId, name: string, crystal: boolean): BoardModel {
  const xtal = crystal ? ['PB6 XTAL1', 'PB7 XTAL2'] : ['PB6', 'PB7'];
  return avrBoard(
    {
      id,
      name,
      i2c: { sda: 'PC4', scl: 'PC5' },
      serial: { tx: 'PD1', rx: 'PD0' },
      spi: { mosi: 'PB3', miso: 'PB4', sck: 'PB5' },
      timers: { tone: { timer: 2, pins: ['PD3', 'PB3'] }, servo: { timer: 1, pins: ['PB1', 'PB2'] } },
      chip: {
        package: 'DIP-28',
        pins: [
          'PC6 RESET', 'PD0', 'PD1', 'PD2', 'PD3', 'PD4', 'VCC', 'GND', ...xtal, 'PD5', 'PD6', 'PD7', 'PB0',
          'PB1', 'PB2', 'PB3', 'PB4', 'PB5', 'AVCC', 'AREF', 'GND', 'PC0', 'PC1', 'PC2', 'PC3', 'PC4', 'PC5',
        ],
      },
    },
    {
      chip: ATMEGA328P,
      clockHz: crystal ? 16_000_000 : 8_000_000,
      pins: [
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((bit) => chipPin(`PD${bit}`, String(bit), { pwm: [3, 5, 6].includes(bit) })),
        ...[0, 1, 2, 3, 4, 5].map((bit) => chipPin(`PB${bit}`, String(8 + bit), { pwm: [1, 2, 3].includes(bit) })),
        ...[0, 1, 2, 3, 4, 5].map((bit) => chipPin(`PC${bit}`, `A${bit}`, { adc: [bit, `A${bit}`] })),
      ],
    },
  );
}

export const BOARDS: Record<BoardId, BoardModel> = {
  uno: avrBoard(
    {
      id: 'uno',
      name: 'Arduino Uno',
      led: '13',
      i2c: { sda: 'A4', scl: 'A5' },
      serial: { tx: '1', rx: '0' },
      spi: UNO_SPI,
      timers: UNO_TIMERS,
    },
    { chip: ATMEGA328P, clockHz: 16_000_000, pins: avrPins(ATMEGA328P_DIGITAL, 'C0 C1 C2 C3 C4 C5') },
  ),
  nano: avrBoard(
    {
      id: 'nano',
      name: 'Arduino Nano',
      led: '13',
      i2c: { sda: 'A4', scl: 'A5' },
      serial: { tx: '1', rx: '0' },
      spi: UNO_SPI,
      timers: UNO_TIMERS,
    },
    { chip: ATMEGA328P, clockHz: 16_000_000, pins: avrPins(ATMEGA328P_DIGITAL, 'C0 C1 C2 C3 C4 C5 - -') },
  ),
  mega: avrBoard(
    {
      id: 'mega',
      name: 'Arduino Mega 2560',
      led: '13',
      i2c: { sda: '20', scl: '21' },
      serial: { tx: '1', rx: '0' },
      moreSerial: [
        { tx: '18', rx: '19' },
        { tx: '16', rx: '17' },
        { tx: '14', rx: '15' },
      ],
      spi: { mosi: '51', miso: '50', sck: '52' },
      // The Servo library takes timer 5 for its first 12 servos.
      timers: { tone: { timer: 2, pins: ['9', '10'] }, servo: { timer: 5, pins: ['44', '45', '46'] } },
      // Arduino's SoftwareSerial page lists 14 and 15 too, but core 1.8.8 gives them no pin change interrupt.
      softwareRx: ['10', '11', '12', '13', '50', '51', '52', '53', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15'],
    },
    { chip: ATMEGA2560, clockHz: 16_000_000, pins: avrPins(MEGA_DIGITAL, 'F0 F1 F2 F3 F4 F5 F6 F7 K0 K1 K2 K3 K4 K5 K6 K7') },
  ),
  // Its Serial is a USB port; pins 0 and 1 are Serial1.
  leonardo: avrBoard(
    {
      id: 'leonardo',
      name: 'Arduino Leonardo',
      led: '13',
      i2c: { sda: '2', scl: '3' },
      serial: 'usb',
      moreSerial: [{ tx: '1', rx: '0' }],
      timers: { tone: { timer: 3, pins: ['5'] }, servo: { timer: 1, pins: ['9', '10'] } },
      // The core's 14 to 17 are on the ICSP header, which isn't drawn.
      softwareRx: ['8', '9', '10', '11'],
    },
    { chip: ATMEGA32U4, clockHz: 16_000_000, pins: leonardoPins() },
  ),
  // On a breadboard with a 16 MHz crystal, so it runs Uno code; PB6 and PB7 hold the crystal and PC6 is reset.
  atmega328p: bareAtmega328p('atmega328p', 'ATmega328P (bare chip)', true),
  // The same on its internal 8 MHz oscillator, without a crystal. PB6 and PB7 are free, but Arduino's core gives them
  // no numbers, so parts aren't offered them.
  atmega328p8: bareAtmega328p('atmega328p8', 'ATmega328P (bare chip, internal 8 MHz)', false),
  // ATTinyCore's numbering, running on the internal 8 MHz oscillator. PB5 is left as the reset pin.
  attiny85: avrBoard(
    {
      id: 'attiny85',
      name: 'ATtiny85 (bare chip)',
      // Its USI works I2C a bit at a time, on PB0 (SDA) and PB2 (SCL).
      i2c: { sda: 'PB0', scl: 'PB2' },
      // ATTinyCore's Serial is in software, on PB0 and PB1 (see avr/softwareSerial.ts).
      serial: { tx: 'PB0', rx: 'PB1', inSoftware: true },
      spi: { mosi: 'PB1', miso: 'PB0', sck: 'PB2' },
      // ATTinyCore's tone() takes timer 1, which makes the PWM on PB1 and PB4, and so does its Servo library, which
      // sketches get instead of the Library Manager's (see BOARD_LIBRARIES in server/compile.ts).
      timers: { tone: { timer: 1, pins: ['PB1', 'PB4'] }, servo: { timer: 1, pins: ['PB1', 'PB4'] } },
      chip: { package: 'DIP-8', pins: ['PB5 RESET', 'PB3', 'PB4', 'GND', 'PB0', 'PB1', 'PB2', 'VCC'] },
    },
    {
      chip: ATTINY85,
      clockHz: 8_000_000,
      pins: [
        chipPin('PB0', '0', { pwm: true }),
        chipPin('PB1', '1', { pwm: true }),
        chipPin('PB2', '2', { adc: [1, 'A1'] }),
        chipPin('PB3', '3', { adc: [3, 'A3'] }),
        chipPin('PB4', '4', { pwm: true, adc: [2, 'A2'] }),
      ],
    },
  ),
  // On a breadboard with a 4 MHz crystal; programs are C for SDCC, with Enki's register header and delays.
  pic16f877a: {
    id: 'pic16f877a',
    name: 'PIC16F877A (bare chip)',
    language: 'c',
    pins: picPins(PIC16F877A),
    i2c: { sda: 'RC4', scl: 'RC3' },
    serial: { tx: 'RC6', rx: 'RC7' },
    chip: {
      package: 'DIP-40',
      pins: [
        'MCLR', 'RA0 AN0', 'RA1 AN1', 'RA2 AN2', 'RA3 AN3', 'RA4 T0CKI', 'RA5 AN4', 'RE0 AN5', 'RE1 AN6', 'RE2 AN7',
        'VDD', 'VSS', 'OSC1', 'OSC2', 'RC0 T1CKI', 'RC1 CCP2', 'RC2 CCP1', 'RC3 SCL', 'RD0', 'RD1',
        'RD2', 'RD3', 'RC4 SDA', 'RC5', 'RC6 TX', 'RC7 RX', 'RD4', 'RD5', 'RD6', 'RD7',
        'VSS', 'VDD', 'RB0 INT', 'RB1', 'RB2', 'RB3', 'RB4', 'RB5', 'RB6', 'RB7',
      ],
    },
    eepromBytes: PIC16F877A.eeprom.bytes,
    create: (hex, random = seededRandom(1), eeprom) => {
      const spec = { chip: PIC16F877A, clockHz: PIC_CLOCK_HZ.pic16f877a };
      return new PicBoard(spec, loadPicHex(hex, PIC16F877A), random, eeprom);
    },
  },
  // The classic 18-pin PIC on a 4 MHz crystal: two ports and Timer0, no A/D, PWM or I2C.
  pic16f84a: {
    id: 'pic16f84a',
    name: 'PIC16F84A (bare chip)',
    language: 'c',
    pins: picPins(PIC16F84A),
    i2c: null,
    serial: null,
    chip: {
      package: 'DIP-18',
      pins: [
        'RA2', 'RA3', 'RA4 T0CKI', 'MCLR', 'VSS', 'RB0 INT', 'RB1', 'RB2', 'RB3',
        'RB4', 'RB5', 'RB6', 'RB7', 'VDD', 'OSC2', 'OSC1', 'RA0', 'RA1',
      ],
    },
    eepromBytes: PIC16F84A.eeprom.bytes,
    create: (hex, random = seededRandom(1), eeprom) => {
      const spec = { chip: PIC16F84A, clockHz: PIC_CLOCK_HZ.pic16f84a };
      return new PicBoard(spec, loadPicHex(hex, PIC16F84A), random, eeprom);
    },
  },
  // The PIC16F877A's pinout and parts with a PIC18's CPU, on a 4 MHz crystal. Its I2C is on RB0 (SDA) and RB1 (SCL).
  pic18f4550: {
    id: 'pic18f4550',
    name: 'PIC18F4550 (bare chip)',
    language: 'c',
    pins: pic18f4550Pins(),
    i2c: { sda: 'RB0', scl: 'RB1' },
    serial: { tx: 'RC6', rx: 'RC7' },
    chip: {
      package: 'DIP-40',
      pins: [
        'MCLR', 'RA0 AN0', 'RA1 AN1', 'RA2 AN2', 'RA3 AN3', 'RA4 T0CKI', 'RA5 AN4', 'RE0 AN5', 'RE1 AN6', 'RE2 AN7',
        'VDD', 'VSS', 'OSC1', 'OSC2', 'RC0 T1CKI', 'RC1 CCP2', 'RC2 CCP1', 'VUSB', 'RD0', 'RD1',
        'RD2', 'RD3', 'RC4 D−', 'RC5 D+', 'RC6 TX', 'RC7 RX', 'RD4', 'RD5', 'RD6', 'RD7',
        'VSS', 'VDD', 'RB0 SDA', 'RB1 SCL', 'RB2 INT2', 'RB3', 'RB4', 'RB5', 'RB6', 'RB7',
      ],
    },
    eepromBytes: PIC18F4550.eeprom.bytes,
    create: (hex, random = seededRandom(1), eeprom) =>
      new Pic18Board(PIC_CLOCK_HZ.pic18f4550, loadPic18Hex(hex, PIC18F4550), random, eeprom),
  },
  // MicroPython 1.29.0 on a Raspberry Pi Pico, at 3.3 V. Its 40 pins are numbered as a DIP-40 chip's, so it's drawn
  // as one, with its LED on GP25. Its REPL and print() go over USB. Its firmware must have loaded (setPicoFirmware).
  pico: {
    id: 'pico',
    name: 'Raspberry Pi Pico',
    language: 'python',
    pins: PICO_PINS,
    led: PICO_LED,
    i2c: PICO_I2C,
    serial: 'usb',
    chip: { package: 'Pico', pins: PICO_HEADER },
    create: (hex, random = seededRandom(1)) => new PicoBoard(picoFirmware(), hex, random),
  },
};

/**
 * The pin on `to` that Arduino code numbers the same as `name` on `from`, so parts and blocks keep their place. A PIC
 * pin counts as the Arduino pin it stands in for (PinInfo.arduino).
 */
export function samePin(name: PinName, from: readonly PinInfo[], to: readonly PinInfo[]): PinName | undefined {
  const pin = from.find((p) => p.name === name);
  if (!pin) return undefined;
  const number = pin.arduino ?? pin.code;
  return (to.find((p) => p.code === number) ?? to.find((p) => p.arduino === number))?.name;
}

/** The pins the board's serial port uses, TX then RX, which Print and typed can't share. */
export function serialPins(board: BoardModel): PinName[] {
  return board.serial && board.serial !== 'usb' ? [board.serial.tx, board.serial.rx] : [];
}

/** The serial port's pins that new parts, and parts moved to free pins, keep off: none on the ATtiny85. */
export function serialPinsKeptFree(board: BoardModel): PinName[] {
  return board.serial && board.serial !== 'usb' && board.serial.inSoftware ? [] : serialPins(board);
}

/** A serial port the serial monitor can show, as Arduino's code names it and numbers it (Board.onSerialOutput). */
export interface SerialPort {
  number: number;
  name: string;
  pins: { tx: PinName; rx: PinName } | 'usb';
  /** A SoftwareSerial port of the sketch's, which the board adds as it runs (Board.addSoftwareSerial). */
  software?: true;
}

/** A SoftwareSerial port a sketch declares (softwarePorts): its name in the code and the pins it sends and reads on. */
export interface SoftwarePort {
  name: string;
  tx: PinName;
  rx: PinName;
}

/**
 * The board's serial ports, Serial first, then Serial1 and so on, then the sketch's SoftwareSerial ports (`software`),
 * numbered after them. None on a board without Serial.
 */
export function serialPorts(board: BoardModel, software: readonly SoftwarePort[] = []): SerialPort[] {
  if (!board.serial) return [];
  const more = (board.moreSerial ?? []).map((pins, index) => ({ number: index + 1, name: `Serial${index + 1}`, pins }));
  const first = more.length + 1;
  const added = software.map(({ name, tx, rx }, index) => ({
    number: first + index,
    name,
    pins: { tx, rx },
    software: true as const,
  }));
  return [{ number: 0, name: 'Serial', pins: board.serial }, ...more, ...added];
}
