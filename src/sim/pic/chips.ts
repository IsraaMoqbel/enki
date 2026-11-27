import type { PinName } from '../board';
import type { ComparatorConfig } from './comparator';
import type { EepromConfig } from './eeprom';

/** The parts of a mid-range PIC chip that the simulator needs to know about. */
export interface PicChip {
  /** Words of program memory, a power of two. Addresses above it wrap around. */
  programWords: number;
  /**
   * Data addresses that reach a register stored at another address, as [first, last, address first reaches].
   * The core registers (INDF, PCL, STATUS, FSR, PCLATH, INTCON) must reach their bank 0 address from every bank.
   */
  mirrors: [number, number, number][];
  /** Data addresses with no register, as [first, last]: they read as 0 and ignore writes. */
  unimplemented: [number, number][];
  /** Peripheral interrupt flag registers and their enable registers (same bit order), all gated by INTCON's PEIE. */
  peripheralInterrupts: { flags: number; enables: number }[];
  /**
   * Interrupts PEIE doesn't gate, beside INTCON's own, as the flag's register and bit and the enable's: the PIC16F84A's
   * EEPROM write, whose EEIE in INTCON is where PEIE is on other chips.
   */
  otherInterrupts?: { flags: number; flag: number; enables: number; enable: number }[];
  /**
   * The I/O ports in order from PORTA (at 05h, its TRIS register at 85h), each as the pins it has: 0x3F is RA0–RA5.
   * Unimplemented bits read as 0 in both registers.
   */
  ports: number[];
  /** Bits a write to TRISx keeps, where they differ from the port's pins, by port index. */
  trisBits?: Record<number, number>;
  /** Pins whose output can only pull low. Written high, they float. */
  openDrain: PinName[];
  /**
   * Pins whose input is a Schmitt trigger in I/O mode (the datasheet's pinout table); the others' are TTL, but for
   * RB0, a Schmitt trigger while it's the external interrupt (see pic16Ports).
   */
  schmittPins: PinName[];
  /** The A/D converter's inputs, on chips that have one. Analog pins read as 0 from their port. */
  analogInputs?: AdcInputs;
  timer1: boolean;
  timer2: boolean;
  /** The CCP modules. */
  ccp: CcpModule[];
  /** The USART, as TX and RX pins. */
  usart?: { tx: PinName; rx: PinName };
  /** The MSSP module, which is the I2C controller here. */
  mssp?: { sda: PinName; scl: PinName };
  eeprom: EepromConfig;
  /** The two comparators and their voltage reference, on chips that have them. */
  comparators?: ComparatorConfig;
  /**
   * Three unimplemented data addresses where code made from a flowchart in debug mode reports each block: its number's
   * low byte, its high byte, then any write to the third to say it's ready. A real chip ignores them.
   */
  debugPort: number;
}

/** A capture/compare/PWM module. */
export interface CcpModule {
  /** The addresses of CCPxCON, CCPRxL and CCPRxH. */
  con: number;
  low: number;
  high: number;
  /** The bits of CCPxCON the program can write. */
  writable: number;
  pin: PinName;
  /** The register and bit of its interrupt flag (CCPxIF). */
  flags: number;
  flag: number;
  /** Whether its special event trigger also starts an A/D conversion. */
  startsAdc: boolean;
  /** Whether it has the compare mode that toggles the pin (a PIC18's mode 0010). */
  toggles: boolean;
  /**
   * How compare mode times its matches. A PIC16 matches when the timer counts up to CCPRx, and its special event
   * trigger acts in the next cycle. A PIC18 matches whenever the timer comes to equal CCPRx, also when the program sets
   * the mode, and its special event trigger sets the flag at once and clears the timer at its next count. Both are as
   * in MPLAB X; the datasheets don't say.
   */
  matchesWhenEqual: boolean;
}

export interface AdcInputs {
  /** The pin on each channel, from AN0. */
  channels: PinName[];
  /** For each value of ADCON1's PCFG bits, which channels are analog (bit n for channel n). */
  byPcfg: number[];
  /** PCFG values that take VREF+ from AN3, and VREF− from AN2, instead of VDD and VSS. */
  vrefPlus: number[];
  vrefMinus: number[];
}

/** What a PIC16's CCP modules have in common. */
const PIC16_CCP = { writable: 0x3f, toggles: false, matchesWhenEqual: false };

// PIC16F877A values come from its datasheet (DS39582B): Figure 2-3 (register file map), Table 2-1 (special function
// registers), Section 4.0 (I/O ports), Register 11-2 (ADCON1) and Figure 14-10 (interrupt logic). Bit masks are
// checked against Microchip's device file (PIC16F877A.PIC in MPLAB X's PIC16Fxxx_DFP).
const CORE_REGISTERS = [0x00, 0x02, 0x03, 0x04, 0x0a, 0x0b];

export const PIC16F877A: PicChip = {
  programWords: 0x2000,
  mirrors: [
    ...[0x80, 0x100, 0x180].flatMap((bank) =>
      CORE_REGISTERS.map((register): [number, number, number] => [bank + register, bank + register, register]),
    ),
    // TMR0 and PORTB appear in banks 0 and 2, OPTION_REG and TRISB in banks 1 and 3.
    [0x101, 0x101, 0x01],
    [0x106, 0x106, 0x06],
    [0x181, 0x181, 0x81],
    [0x186, 0x186, 0x86],
    // The last 16 bytes of every bank are the same common RAM.
    [0xf0, 0xff, 0x70],
    [0x170, 0x17f, 0x70],
    [0x1f0, 0x1ff, 0x70],
  ],
  unimplemented: [
    [0x8f, 0x90],
    [0x95, 0x97],
    [0x9a, 0x9b],
    [0x105, 0x105],
    [0x107, 0x109],
    [0x185, 0x185],
    [0x187, 0x189],
  ],
  peripheralInterrupts: [
    { flags: 0x0c, enables: 0x8c }, // PIR1, PIE1
    { flags: 0x0d, enables: 0x8d }, // PIR2, PIE2
  ],
  ports: [0x3f, 0xff, 0xff, 0xff, 0x07],
  // TRISE also holds the parallel slave port's IBOV and PSPMODE bits (Register 4-1).
  trisBits: { 4: 0x37 },
  openDrain: ['RA4'],
  // Table 1-3 and section 4.0: RA4, and PORTC, PORTD and PORTE (in I/O mode, not as the parallel slave port).
  schmittPins: ['RA4', ...['C', 'D'].flatMap((port) => [0, 1, 2, 3, 4, 5, 6, 7].map((bit) => `R${port}${bit}`)), 'RE0', 'RE1', 'RE2'],
  analogInputs: {
    channels: ['RA0', 'RA1', 'RA2', 'RA3', 'RA5', 'RE0', 'RE1', 'RE2'],
    // PCFG 0000 to 1111. Pins used as voltage references count as analog.
    byPcfg: [0xff, 0xff, 0x1f, 0x1f, 0x0b, 0x0b, 0x00, 0x00, 0xff, 0x3f, 0x3f, 0x3f, 0x1f, 0x0f, 0x01, 0x0d],
    vrefPlus: [0b0001, 0b0011, 0b0101, 0b1000, 0b1010, 0b1011, 0b1100, 0b1101, 0b1111],
    vrefMinus: [0b1000, 0b1011, 0b1100, 0b1101, 0b1111],
  },
  timer1: true,
  timer2: true,
  ccp: [
    // CCP1, CCP1IF in PIR1
    { ...PIC16_CCP, con: 0x17, low: 0x15, high: 0x16, pin: 'RC2', flags: 0x0c, flag: 0x04, startsAdc: false },
    // CCP2, CCP2IF in PIR2
    { ...PIC16_CCP, con: 0x1d, low: 0x1b, high: 0x1c, pin: 'RC1', flags: 0x0d, flag: 0x01, startsAdc: true },
  ],
  usart: { tx: 'RC6', rx: 'RC7' },
  mssp: { sda: 'RC4', scl: 'RC3' },
  // EEIF is in PIR2. The datasheet gives a write 4 ms typically and 8 at most (parameter D122); MPLAB X takes 8.
  eeprom: {
    bytes: 256,
    eecon1: 0x18c,
    eecon2: 0x18d,
    eedata: 0x10c,
    eeadr: 0x10d,
    bits: 0x8f,
    flags: 0x0d,
    flag: 0x10,
    writeSeconds: 8e-3,
    readsWhileWr: false,
  },
  // CMCON, CVRCON, and CMIF in PIR2.
  comparators: { cmcon: 0x9c, cvrcon: 0x9d, cvrconBits: 0xef, flags: 0x0d, flag: 0x40, highWhenEqual: true },
  debugPort: 0x95,
};

// PIC16F84A values come from its datasheet (DS35007): Figure 2-2 (register file map), Table 2-1, section 3.0 (data
// EEPROM) and section 4.0 (I/O ports). Its 68 bytes of RAM appear in both banks; it has no banks 2 and 3, so addresses
// there reach banks 0 and 1.
export const PIC16F84A: PicChip = {
  programWords: 0x400,
  mirrors: [
    ...CORE_REGISTERS.map((register): [number, number, number] => [0x80 + register, 0x80 + register, register]),
    [0x8c, 0xcf, 0x0c],
    [0x100, 0x1ff, 0x000],
  ],
  unimplemented: [
    [0x07, 0x07],
    [0x50, 0x7f],
    [0x87, 0x87],
    [0xd0, 0xff],
  ],
  peripheralInterrupts: [],
  // EEIF is in EECON1 and EEIE in INTCON.
  otherInterrupts: [{ flags: 0x88, flag: 0x10, enables: 0x0b, enable: 0x40 }],
  ports: [0x1f, 0xff],
  openDrain: ['RA4'],
  // Table 1-1 and section 4.1: RA4/T0CKI.
  schmittPins: ['RA4'],
  timer1: false,
  timer2: false,
  ccp: [],
  // 64 bytes; EEADR can name 256. A write takes 4 ms, as in MPLAB X, which is typical (parameter D122).
  eeprom: {
    bytes: 64,
    eecon1: 0x88,
    eecon2: 0x89,
    eedata: 0x08,
    eeadr: 0x09,
    bits: 0x1f,
    flags: 0x88,
    flag: 0x10,
    writeSeconds: 4e-3,
    readsWhileWr: false,
  },
  debugPort: 0x50,
};
