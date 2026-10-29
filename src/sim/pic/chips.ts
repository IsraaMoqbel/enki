import type { PinName } from '../board';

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
   * The I/O ports in order from PORTA (at 05h, its TRIS register at 85h), each as the pins it has: 0x3F is RA0–RA5.
   * Unimplemented bits read as 0 in both registers.
   */
  ports: number[];
  /** Bits a write to TRISx keeps, where they differ from the port's pins, by port index. */
  trisBits?: Record<number, number>;
  /** Pins whose output can only pull low. Written high, they float. */
  openDrain: PinName[];
  /**
   * The ADC's input pins by channel, and for each value of ADCON1's PCFG bits, which channels are analog (bit n for
   * channel n). Analog pins read as 0 from their port.
   */
  analogInputs?: { channels: PinName[]; byPcfg: number[] };
  timer1: boolean;
  timer2: boolean;
}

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
  analogInputs: {
    channels: ['RA0', 'RA1', 'RA2', 'RA3', 'RA5', 'RE0', 'RE1', 'RE2'],
    // PCFG 0000 to 1111. Pins used as voltage references count as analog.
    byPcfg: [0xff, 0xff, 0x1f, 0x1f, 0x0b, 0x0b, 0x00, 0x00, 0xff, 0x3f, 0x3f, 0x3f, 0x1f, 0x0f, 0x01, 0x0d],
  },
  timer1: true,
  timer2: true,
};
