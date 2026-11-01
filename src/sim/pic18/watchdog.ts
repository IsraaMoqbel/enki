import type { PicPeripheral } from '../pic/picCpu';
import type { Pic18Cpu } from './pic18Cpu';

// Section 25.2 (the watchdog timer) of the PIC18F4550 datasheet (DS39632E).

const WDTCON = 0xfd1;
const SWDTEN = 0x01;
/** CONFIG2H (Register 25-4): WDTEN turns the watchdog on for good; WDTPS (bits 4–1) sets its postscaler. */
const CONFIG2H = 3;
const WDTEN = 0x01;
/** The period without the postscaler: 4 ms typical (parameter 31 in section 28.0), from the internal RC oscillator. */
const PERIOD_SECONDS = 0.004;

/**
 * A PIC18's watchdog timer: on when the configuration bytes say so, or when the program sets WDTCON's SWDTEN. Unless
 * CLRWDT or SLEEP clears it first, it times out after 4 ms times its postscaler (1:1 to 1:32768), which resets a
 * running chip and wakes a sleeping one.
 */
export class Watchdog implements PicPeripheral {
  private readonly cpu: Pic18Cpu;
  /** Oscillator cycles per time-out, with the postscaler. */
  private readonly period: number;
  /** Oscillator cycles since the watchdog was last cleared. */
  private elapsed = 0;

  constructor(cpu: Pic18Cpu, clockHz: number) {
    this.cpu = cpu;
    const postscale = 1 << ((cpu.config[CONFIG2H] >> 1) & 0x0f);
    this.period = Math.round(PERIOD_SECONDS * clockHz) * postscale;
    cpu.onClearWatchdog = () => (this.elapsed = 0);
  }

  tick(cycles: number): void {
    if (!(this.cpu.config[CONFIG2H] & WDTEN) && !(this.cpu.data[WDTCON] & SWDTEN)) return;
    // Four oscillator cycles to an instruction cycle; the watchdog's own oscillator runs on in Sleep.
    this.elapsed += cycles * 4;
    if (this.elapsed < this.period) return;
    this.elapsed = 0;
    this.cpu.watchdogTimeout();
  }

  reset(): void {
    this.elapsed = 0;
  }
}
