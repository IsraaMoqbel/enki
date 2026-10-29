/** What a 16×2 character LCD shows. */
export interface LcdScreen {
  /** Character codes on screen, 16 per row, top row first. All spaces while the display is off. */
  characters: Uint8Array;
  /** Patterns of custom characters 0–7 (from createChar): 8 rows each, 5 bits per row. */
  customCharacters: Uint8Array;
  backlight: boolean;
  /** Where the cursor is, if it's switched on and on screen. */
  cursor: { x: number; y: number; underline: boolean; blink: boolean } | null;
}

const COLUMNS = 16;
const ROWS = 2;
// Display memory holds 40 characters per line, at addresses 0x00–0x27 (line 1) and 0x40–0x67 (line 2).
const LINE_LENGTH = 40;
const LINE_2 = 0x40;
const SPACE = 0x20;

/**
 * The HD44780 controller inside 16×2 character LCDs, wired as a 2-line display. It acts on its data lines each time
 * its E (enable) pin falls. Reads (RW high) aren't modelled: Arduino LCD libraries only write.
 */
export class Hd44780 {
  private readonly ddram = new Uint8Array(0x80).fill(SPACE);
  private readonly cgram = new Uint8Array(64);
  private address = 0;
  private usingCgram = false;
  private increment = true;
  private shiftOnWrite = false;
  /** The display-memory column shown at the screen's left edge. Display shifts move it. */
  private windowStart = 0;
  private displayOn = false;
  private cursorOn = false;
  private blinkOn = false;
  // The controller powers up in 8-bit mode; libraries switch it to 4-bit mode with a function-set instruction.
  private eightBit = true;
  private highNibble: number | null = null;

  /** E fell: act on RS (true for data, false for an instruction) and D7–D0. In 4-bit mode only D7–D4 count. */
  latch(rs: boolean, data: number): void {
    if (this.eightBit) return this.execute(rs, data);
    if (this.highNibble === null) {
      this.highNibble = data & 0xf0;
      return;
    }
    const byte = this.highNibble | (data >> 4);
    this.highNibble = null;
    this.execute(rs, byte);
  }

  screen(backlight: boolean): LcdScreen {
    const characters = new Uint8Array(COLUMNS * ROWS).fill(SPACE);
    const start = mod(this.windowStart, LINE_LENGTH);
    let cursor: LcdScreen['cursor'] = null;
    if (this.displayOn) {
      for (let row = 0; row < ROWS; row++) {
        for (let x = 0; x < COLUMNS; x++) {
          characters[row * COLUMNS + x] = this.ddram[row * LINE_2 + ((start + x) % LINE_LENGTH)];
        }
      }
      const x = mod((this.address & 0x3f) - start, LINE_LENGTH);
      if ((this.cursorOn || this.blinkOn) && !this.usingCgram && x < COLUMNS) {
        cursor = { x, y: this.address & LINE_2 ? 1 : 0, underline: this.cursorOn, blink: this.blinkOn };
      }
    }
    return { characters, customCharacters: this.cgram.slice(), backlight, cursor };
  }

  private execute(rs: boolean, byte: number) {
    if (rs) return this.writeData(byte);
    // Each instruction is identified by its highest set bit (HD44780 datasheet, table 6).
    if (byte & 0x80) {
      this.address = byte & 0x7f;
      this.usingCgram = false;
    } else if (byte & 0x40) {
      this.address = byte & 0x3f;
      this.usingCgram = true;
    } else if (byte & 0x20) {
      this.eightBit = (byte & 0x10) !== 0;
      this.highNibble = null;
    } else if (byte & 0x10) {
      const right = (byte & 0x04) !== 0;
      if (byte & 0x08) this.windowStart += right ? -1 : 1;
      else this.moveAddress(right ? 1 : -1);
    } else if (byte & 0x08) {
      this.displayOn = (byte & 0x04) !== 0;
      this.cursorOn = (byte & 0x02) !== 0;
      this.blinkOn = (byte & 0x01) !== 0;
    } else if (byte & 0x04) {
      this.increment = (byte & 0x02) !== 0;
      this.shiftOnWrite = (byte & 0x01) !== 0;
    } else if (byte & 0x02) {
      this.home();
    } else if (byte & 0x01) {
      this.ddram.fill(SPACE);
      this.increment = true;
      this.home();
    }
  }

  private writeData(byte: number) {
    if (this.usingCgram) {
      this.cgram[this.address] = byte & 0x1f;
    } else {
      this.ddram[this.address] = byte;
      if (this.shiftOnWrite) this.windowStart += this.increment ? 1 : -1;
    }
    this.moveAddress(this.increment ? 1 : -1);
  }

  private moveAddress(step: number) {
    if (this.usingCgram) {
      this.address = (this.address + step) & 0x3f;
      return;
    }
    // Running off the end of one line continues on the other.
    const column = (this.address & 0x3f) + step;
    const line = this.address & LINE_2;
    if (column >= LINE_LENGTH) this.address = line ^ LINE_2;
    else if (column < 0) this.address = (line ^ LINE_2) | (LINE_LENGTH - 1);
    else this.address = line | column;
  }

  private home() {
    this.address = 0;
    this.usingCgram = false;
    this.windowStart = 0;
  }
}

function mod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}
