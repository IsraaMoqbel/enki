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
}

// PIC16F877A values come from its datasheet (DS39582B): Figure 2-3 (register file map), Table 2-1 (special function
// registers) and Figure 14-10 (interrupt logic).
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
};
