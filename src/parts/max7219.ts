// The MAX7219 LED driver, from Maxim's datasheet, as an 8×8 LED matrix module has it: each of its 8 digit registers
// lights a row, the top bit the leftmost dot, as Arduino's LedControl library takes them.

// Registers, by the address in a word's top byte.
const DIGIT_0 = 0x1;
const DECODE_MODE = 0x9;
const INTENSITY = 0xa;
const SCAN_LIMIT = 0xb;
const SHUTDOWN = 0xc;
const DISPLAY_TEST = 0xf;

/**
 * Code B, the font a digit register shows with its bit in the decode-mode register set: 0–9, -, E, H, L, P and blank,
 * as segments A–G in bits 6–0. The decimal point (bit 7) comes from the register.
 */
const CODE_B = [0x7e, 0x30, 0x6d, 0x79, 0x33, 0x5b, 0x5f, 0x70, 0x7f, 0x7b, 0x01, 0x4f, 0x37, 0x0e, 0x67, 0x00];

/**
 * A MAX7219. Each rising edge of CLK shifts DIN into a 16-bit shift register, and LOAD (CS) rising latches its last 16
 * bits: the register's address in bits 11–8 and its value in bits 7–0, top bit first. The bit shifted out of the top
 * goes out on DOUT, to the next chip's DIN in a chain, so chips in a chain make one long shift register: what's shifted
 * first ends up in the last chip, and a chip sent a word for address 0 (no-op) keeps what it had. It powers up shut
 * down, with only digit 0 scanned at the lowest intensity; the digit registers start dark here.
 */
export class Max7219 {
  private shiftRegister = 0;
  private readonly digits = new Uint8Array(8);
  private decodeMode = 0;
  private intensity = 0;
  private scanLimit = 0;
  private shutdown = true;
  private displayTest = false;

  /** CLK rose with DIN at `high`. Gives the bit shifted out on DOUT. */
  shift(high: boolean): boolean {
    const out = (this.shiftRegister & 0x8000) !== 0;
    this.shiftRegister = ((this.shiftRegister << 1) | (high ? 1 : 0)) & 0xffff;
    return out;
  }

  /** LOAD (CS) rose: the last 16 bits shifted in go to their register. */
  load(): void {
    const address = (this.shiftRegister >> 8) & 0xf;
    const value = this.shiftRegister & 0xff;
    if (address >= DIGIT_0 && address < DIGIT_0 + 8) this.digits[address - DIGIT_0] = value;
    else if (address === DECODE_MODE) this.decodeMode = value;
    else if (address === INTENSITY) this.intensity = value & 0xf;
    else if (address === SCAN_LIMIT) this.scanLimit = value & 0x7;
    else if (address === SHUTDOWN) this.shutdown = (value & 1) === 0;
    else if (address === DISPLAY_TEST) this.displayTest = (value & 1) === 1;
  }

  /**
   * Each dot's brightness, 0 to 1, row by row from the top left: the share of the time it's lit, which the intensity
   * register sets from 1/32 to 31/32. Display test lights them all at full intensity, whatever the other registers say.
   */
  dots(): number[] {
    if (this.displayTest) return Array<number>(64).fill(31 / 32);
    const brightness = (2 * this.intensity + 1) / 32;
    const dots: number[] = [];
    for (let row = 0; row < 8; row++) {
      const shown = !this.shutdown && row <= this.scanLimit;
      let bits = this.digits[row];
      if (this.decodeMode & (1 << row)) bits = (bits & 0x80) | CODE_B[bits & 0xf];
      for (let column = 0; column < 8; column++) dots.push(shown && bits & (0x80 >> column) ? brightness : 0);
    }
    return dots;
  }
}
