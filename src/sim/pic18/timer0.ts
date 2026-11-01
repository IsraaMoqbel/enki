import type { PicCore, PicPeripheral } from '../pic/picCpu';
import type { PicPorts } from '../pic/picPorts';
import { INTCON } from './pic18Cpu';

// Section 11.0 (Timer0) of the PIC18F4550 datasheet (DS39632E).

const TMR0L = 0xfd6;
const TMR0H = 0xfd7;
const T0CON = 0xfd5;
const TMR0IF = 0x04; // INTCON
// T0CON bits (Register 11-1).
const TMR0ON = 0x80;
const T08BIT = 0x40; // 1: 8 bits, 0: 16 bits
const T0CS = 0x20; // 1: count edges on T0CKI (RA4), 0: count instruction cycles
const T0SE = 0x10; // 1: count falling edges on T0CKI, 0: rising edges
const PSA = 0x08; // 1: no prescaler
const T0PS = 0x07; // prescaler 1:2 to 1:256
/** Instruction cycles a write to TMR0L holds it still: its own and the two after it (section 11.3). */
const WRITE_INHIBIT = 3;

/**
 * A PIC18's Timer0: an 8- or 16-bit timer that counts instruction cycles or edges on T0CKI, through a prescaler of its
 * own, and sets TMR0IF when it overflows. In 16-bit mode TMR0H is a buffer: reading TMR0L loads it with the high byte,
 * and writing TMR0L loads the high byte from it.
 */
export class Timer0 implements PicPeripheral {
  private readonly cpu: PicCore;
  private prescaler = 0;
  private inhibit = 0;
  /** The high byte of the count in 16-bit mode; TMR0H only buffers it. */
  private high = 0;

  constructor(cpu: PicCore, ports: PicPorts) {
    this.cpu = cpu;
    cpu.writeHooks[TMR0L] = () => {
      // A write also clears the prescaler, and in 16-bit mode loads the high byte from TMR0H.
      this.inhibit = WRITE_INHIBIT;
      this.prescaler = 0;
      this.high = cpu.data[TMR0H];
    };
    cpu.readHooks[TMR0L] = () => {
      cpu.data[TMR0H] = this.high;
      return cpu.data[TMR0L];
    };
    ports.onInput('RA4', (high) => {
      const t0con = cpu.data[T0CON];
      // T0CKI is synchronized to the instruction clock, which stops during Sleep.
      if (t0con & TMR0ON && t0con & T0CS && !cpu.clockStopped && high === !(t0con & T0SE)) this.count();
    });
    this.reset();
  }

  tick(cycles: number): void {
    const t0con = this.cpu.data[T0CON];
    for (let cycle = 0; cycle < cycles; cycle++) {
      if (this.inhibit > 0) this.inhibit--;
      else if (t0con & TMR0ON && !(t0con & T0CS) && !this.cpu.clockStopped) this.count();
    }
  }

  /** Table 4-4: T0CON goes to 1111 1111 and TMR0H to 0 on every reset; TMR0L keeps its value. */
  reset(): void {
    this.cpu.data[T0CON] = 0xff;
    this.cpu.data[TMR0H] = 0;
    this.high = 0;
    this.prescaler = 0;
    this.inhibit = 0;
  }

  /** One clock for Timer0, through the prescaler unless PSA bypasses it. */
  private count(): void {
    const { data } = this.cpu;
    const t0con = data[T0CON];
    if (!(t0con & PSA)) {
      this.prescaler = (this.prescaler + 1) & 0xff;
      if (this.prescaler & ((2 << (t0con & T0PS)) - 1)) return;
    }
    const low = (data[TMR0L] + 1) & 0xff;
    data[TMR0L] = low;
    if (low) return;
    if (!(t0con & T08BIT)) {
      this.high = (this.high + 1) & 0xff;
      if (this.high) return;
    }
    data[INTCON] |= TMR0IF;
  }
}
