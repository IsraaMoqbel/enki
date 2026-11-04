import type { CPU } from 'avr8js';

/** Where a chip's PLL control and status register is in data memory. */
export interface PllConfig {
  PLLCSR: number;
}

// PLLCSR's bits.
const PLOCK = 1 << 0;
const PLLE = 1 << 1;

/**
 * The PLL of an AVR with USB, such as the ATmega32U4's, which makes the 48 MHz that USB runs on. Arduino's core turns
 * it on before setup() and waits for it to lock (PLOCK), so a sketch doesn't start without it. Here it locks as soon as
 * it's on (PLLE); a real one takes a moment.
 */
export class AvrPll {
  constructor(cpu: CPU, { PLLCSR }: PllConfig) {
    // PLOCK reads only.
    cpu.writeHooks[PLLCSR] = (value) => {
      cpu.data[PLLCSR] = (value & ~PLOCK) | (value & PLLE ? PLOCK : 0);
      return true;
    };
  }
}
