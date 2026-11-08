import type { ComparatorConfig } from '../pic/comparator';
import type { EepromConfig } from '../pic/eeprom';

/** The parts of a PIC18 chip that the simulator needs to know about. */
export interface Pic18Chip {
  /** Bytes of program memory. Reading past it gives 0, which runs as NOP. */
  programBytes: number;
  /** Data addresses with no register, as [first, last]: they read as 0 and ignore writes. */
  unimplemented: [number, number][];
  /** Registers with bits that read as 0 and ignore writes, as the bits each one has, by address. */
  implementedBits: Record<number, number>;
  /** Access RAM's first address in bank 15: the access bank is 0x000 up to this, then 0xF00 + this up to 0xFFF. */
  accessSplit: number;
  /**
   * Peripheral interrupt flag registers with their enable and priority registers (same bit order). In compatibility
   * mode INTCON's PEIE gates them all.
   */
  peripheralInterrupts: { flags: number; enables: number; priorities: number }[];
  /** The configuration bytes (at 0x300000) of an erased chip, which a HEX file without them leaves. */
  configDefaults: number[];
  /** The bits each configuration byte has. */
  configBits: number[];
  /** DEVID2:DEVID1, read from 0x3FFFFF and 0x3FFFFE, with the revision as 0. */
  deviceId: number;
  eeprom: EepromConfig;
  comparators: ComparatorConfig;
  /**
   * Three unimplemented data addresses where code made from a flowchart in debug mode reports each block, as on the
   * PIC16 (`PicChip.debugPort`). They're in the access bank, so a write takes one instruction.
   */
  debugPort: number;
}

// PIC18F4550 values come from its datasheet (DS39632E): Figure 5-6 (data memory map), Table 5-1 (special function
// registers), Section 5.3.3 (access bank), Table 25-1 (configuration bits and device ID) and Section 9.0 (interrupts).
// They're checked against Microchip's device file (PIC18F4550.PIC in MPLAB X's PIC18Fxxxx_DFP).
export const PIC18F4550: Pic18Chip = {
  programBytes: 0x8000,
  unimplemented: [
    // Banks 8 to 14 and the start of bank 15. Banks 4 to 7 are the USB RAM, which is ordinary RAM while USB is off.
    [0x800, 0xf61],
    [0xf85, 0xf88],
    [0xf8e, 0xf91],
    [0xf97, 0xf9a],
    [0xf9c, 0xf9c],
    [0xfa3, 0xfa5],
    [0xfaa, 0xfaa],
    [0xfb9, 0xfb9],
    [0xfd4, 0xfd4],
  ],
  implementedBits: {
    0xf64: 0xdf, // SPPEPS
    0xf65: 0x03, // SPPCON
    0xf67: 0x07, // UFRMH
    0xf68: 0x7f, // UIR
    0xf69: 0x7f, // UIE
    0xf6a: 0x9f, // UEIR
    0xf6b: 0x9f, // UEIE
    0xf6c: 0x7e, // USTAT
    0xf6d: 0x7e, // UCON
    0xf6e: 0x7f, // UADDR
    0xf6f: 0xdf, // UCFG
    ...Object.fromEntries(Array.from({ length: 16 }, (_, endpoint) => [0xf70 + endpoint, 0x1f])), // UEP0–UEP15
    0xf80: 0x7f, // PORTA
    0xf82: 0xf7, // PORTC
    0xf84: 0x8f, // PORTE
    0xf89: 0x7f, // LATA
    0xf8b: 0xc7, // LATC
    0xf8d: 0x07, // LATE
    0xf92: 0x7f, // TRISA
    0xf94: 0xc7, // TRISC
    0xf96: 0x07, // TRISE
    0xf9b: 0x9f, // OSCTUNE
    0xfa6: 0xdf, // EECON1
    0xfb8: 0xfb, // BAUDCON
    0xfba: 0x3f, // CCP2CON
    0xfc0: 0xbf, // ADCON2
    0xfc1: 0x3f, // ADCON1
    0xfc2: 0x3f, // ADCON0
    0xfca: 0x7f, // T2CON
    0xfd0: 0xdf, // RCON
    0xfd1: 0x01, // WDTCON
    0xfd2: 0xbf, // HLVDCON
    0xfd8: 0x1f, // STATUS
    0xfda: 0x0f, // FSR2H
    0xfe0: 0x0f, // BSR
    0xfe2: 0x0f, // FSR1H
    0xfea: 0x0f, // FSR0H
    0xff0: 0xdb, // INTCON3
    0xff1: 0xf5, // INTCON2
    0xff8: 0x3f, // TBLPTRU
    0xffb: 0x1f, // PCLATU
    0xffc: 0xdf, // STKPTR
    0xfff: 0x1f, // TOSU
  },
  accessSplit: 0x60,
  peripheralInterrupts: [
    { flags: 0xf9e, enables: 0xf9d, priorities: 0xf9f }, // PIR1, PIE1, IPR1
    { flags: 0xfa1, enables: 0xfa0, priorities: 0xfa2 }, // PIR2, PIE2, IPR2
  ],
  configDefaults: [0x00, 0x05, 0x1f, 0x1f, 0x00, 0x83, 0x85, 0x00, 0x0f, 0xc0, 0x0f, 0xe0, 0x0f, 0x40],
  configBits: [0x3f, 0xcf, 0x3f, 0x1f, 0x00, 0x87, 0xe5, 0x00, 0x0f, 0xc0, 0x0f, 0xe0, 0x0f, 0x40],
  deviceId: 0x1200,
  // Section 7.0. EEIF is in PIR2. A write takes 4 ms, which is typical (parameter D122); MPLAB X stops the CPU for
  // those 4 ms, though the datasheet's Example 7-2 runs code while it writes.
  eeprom: {
    bytes: 256,
    eecon1: 0xfa6,
    eecon2: 0xfa7,
    eedata: 0xfa8,
    eeadr: 0xfa9,
    bits: 0xdf,
    flags: 0xfa1,
    flag: 0x10,
    writeSeconds: 4e-3,
    readsWhileWr: true,
  },
  // Sections 22.0 and 23.0: CMCON, CVRCON with CVRSS, and CMIF in PIR2.
  comparators: { cmcon: 0xfb4, cvrcon: 0xfb5, cvrconBits: 0xff, flags: 0xfa1, flag: 0x40, highWhenEqual: false },
  debugPort: 0xf85,
};
