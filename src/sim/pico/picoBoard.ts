import { ConsoleLogger, GPIOPinState, I2CMode, LogLevel, Simulator, type GPIOPin, type RP2040, type RPI2C } from 'rp2040js';
import { SKIP_WAIT, type Board, type I2cDevice, type PinInfo, type PinLevel, type PinName } from '../board';
import { FLOAT_SECONDS, SUPPLY_VOLTS, readsHigh, type InputBuffer } from '../inputs';
import { LINE_DEPTH, REPORT_BLOCK, SKIP_WAIT_AT, VARIABLES_AT, WATCH_ASK, WATCH_READY } from './debugPort';
import { FLASH_START, loadFlashHex, loadUf2 } from './flash';
import { I2cPinBus } from '../i2cPins';
import { UsbSerial } from './usbSerial';

/** What every Pico runs: the RP2040's boot ROM, and MicroPython in flash. */
export interface PicoFirmware {
  /** The boot ROM, as 32-bit words. */
  bootrom: Uint32Array;
  /** MicroPython for the Pico, as a UF2 file: Enki's own build of it, with sys.settrace (firmware/README.md). */
  micropython: Uint8Array;
}

let firmware: PicoFirmware | null = null;

/** Gives Pico boards their firmware, before the first one starts: the app loads it once, tests from its files. */
export function setPicoFirmware(loaded: PicoFirmware): void {
  firmware = loaded;
}

/** The firmware setPicoFirmware gave. */
export function picoFirmware(): PicoFirmware {
  if (!firmware) throw new Error('The Pico’s firmware hasn’t loaded yet');
  return firmware;
}

/** The GPIO pins on the Pico's header: GP0–GP22, then GP26–GP28, which are also the A/D's inputs 0–2. */
const HEADER_GPIOS = [...Array.from({ length: 23 }, (_, n) => n), 26, 27, 28];
/** The Pico's own LED, on a GPIO that isn't on the header. */
export const PICO_LED = 'GP25';
const ADC_FIRST_GPIO = 26;
const ADC_MAX = 4095;
/** A GPIO pad at reset (RP2040 datasheet, 2.19.6.3): input on, 4 mA drive, pull-down, Schmitt trigger. */
const PAD_RESET = 0x56;

/**
 * The Pico's header pins parts can use. Each GPn stands in for the Uno's pin n up to 13, and GP26–GP28 for A0–A2, so
 * switching boards keeps parts in place. Every GPIO can make PWM and has a pull-up.
 */
export const PICO_PINS: readonly PinInfo[] = HEADER_GPIOS.map((n) => {
  const analog = n >= ADC_FIRST_GPIO;
  const arduino = analog ? `A${n - ADC_FIRST_GPIO}` : n <= 13 ? String(n) : undefined;
  return {
    name: `GP${n}`,
    digital: true,
    analog,
    pwm: true,
    code: String(n),
    ...(analog && { analogCode: String(n) }),
    ...(arduino && { arduino }),
  };
});

/** Where the LCD's I2C wires go: GP4 and GP5, where MicroPython's I2C(0) has its SDA and SCL unless told otherwise. */
export const PICO_I2C = { sda: 'GP4', scl: 'GP5' };
/** The function a GPIO takes to be an I2C controller's SDA or SCL (RP2040 datasheet, section 2.19.2). */
const FUNCTION_I2C = 3;

/** The Pico's 40 pins, from pin 1 at the top left by the USB socket, as BoardModel.chip lists them. */
export const PICO_HEADER = [
  'GP0', 'GP1', 'GND', 'GP2', 'GP3', 'GP4', 'GP5', 'GND', 'GP6', 'GP7',
  'GP8', 'GP9', 'GND', 'GP10', 'GP11', 'GP12', 'GP13', 'GND', 'GP14', 'GP15',
  'GP16', 'GP17', 'GND', 'GP18', 'GP19', 'GP20', 'GP21', 'GND', 'GP22', 'RUN',
  'GP26 ADC0', 'GP27 ADC1', 'AGND', 'GP28 ADC2', 'ADC_VREF', '3V3(OUT)', '3V3_EN', 'GND', 'VSYS', 'VBUS',
];

const LEVELS: Record<GPIOPinState, PinLevel> = {
  [GPIOPinState.Low]: 'low',
  [GPIOPinState.High]: 'high',
  [GPIOPinState.Input]: 'input',
  [GPIOPinState.InputPullUp]: 'input',
  [GPIOPinState.InputPullDown]: 'input',
  [GPIOPinState.InputBusKeeper]: 'input',
};

/** What a pin has connected to it, beyond the chip: a part driving it, or a voltage a part applies. */
interface PinInput {
  driven?: boolean;
  volts?: number;
  /** The voltage it floats at with nothing connected and no pull. */
  floating?: number;
  /** What it last read, for its Schmitt trigger's hysteresis. */
  high?: boolean;
}

/**
 * Where the RP2040's inputs switch, with the Schmitt trigger its pads have on from reset (PADS_BANK0's SCHMITT):
 * VIH min 2.0 V and VIL max 0.8 V at IOVDD 3.3 V (RP2040 datasheet, Table 646), in Enki's volts, which scale the
 * Pico's 3.3 V to 5 V.
 */
const PICO_INPUTS: InputBuffer = { rising: (2.0 / 3.3) * SUPPLY_VOLTS, falling: (0.8 / 3.3) * SUPPLY_VOLTS };

/**
 * A Raspberry Pi Pico running MicroPython, on rp2040js, with the program it was given in its file system. Its USB
 * port is connected to a computer with the serial port open, as the serial monitor (UsbSerial).
 *
 * Parts work in Enki's 5 V terms (src/sim/inputs.ts); the Pico runs at 3.3 V, so a voltage is scaled to its own: a
 * knob at its middle applies 2.5 V of 5, which the A/D reads as half of 3.3 V.
 */
export class PicoBoard implements Board {
  readonly pins = PICO_PINS;
  readonly mcu: RP2040;
  private readonly simulator: Simulator;
  private readonly usb: UsbSerial;
  private readonly inputs = new Map<number, PinInput>();
  private readonly random: (() => number) | null;
  private readonly i2cDevices = new Map<number, I2cDevice>();
  private readonly i2cWires = new I2cPinBus(this.i2cDevices);
  private blockListener: ((index: number) => boolean) | null = null;
  /** For the Code tab's program: called with each line of main.py it comes to (see onAddress). */
  private lineListener: ((line: number) => boolean) | null = null;
  /** How deep in main.py's calls the program was at the last line it reported. */
  private depth = 0;
  /** Whether the line listener wants run() to stop, once the program has written its variables. */
  private pausing = false;
  /** Whether a block or line listener has stopped run(). */
  private stopped = false;
  /** Writes one of the watchdog's registers, by its address, as the chip does. */
  private readonly writeWatchdog: (address: number, value: number) => void;

  /**
   * `hex` is the HEX file of the flash the program is in (fileSystemHex). Without `random`, a pin with nothing
   * holding it reads LOW.
   */
  constructor(firmware: PicoFirmware, hex: string, random: (() => number) | null = null) {
    this.simulator = new Simulator();
    this.random = random;
    const mcu = this.simulator.rp2040;
    this.mcu = mcu;
    // Each pad as the RP2040 starts it, with its input on (PADS_BANK0's GPIOn reset value). rp2040js starts them with
    // it off, so a pin read without setting it up, as Pin(26).value() is, would read 0.
    for (const gpio of mcu.gpio) gpio.padValue = PAD_RESET;
    mcu.logger = new ConsoleLogger(LogLevel.Error);
    mcu.loadBootrom(firmware.bootrom);
    loadUf2(firmware.micropython, mcu.flash);
    loadFlashHex(hex, mcu.flash);
    this.usb = new UsbSerial(mcu.usbCtrl);
    mcu.i2c.forEach((controller, index) => this.connectI2c(controller, index));
    // The debug port (debugPort.ts): a block's report ends a Wait the debugger stepped over, and may pause the run; a
    // line's may too, once the program has written its variables.
    const watchdog = mcu.findPeripheral(REPORT_BLOCK);
    const write = watchdog.writeUint32.bind(watchdog);
    this.writeWatchdog = (address, value) => write(address & 0xfff, value);
    watchdog.writeUint32 = (offset, value) => {
      write(offset, value);
      if (offset !== (REPORT_BLOCK & 0xfff)) return;
      if (this.lineListener) return this.reportLine(value >>> 0);
      this.writeWatchdog(SKIP_WAIT_AT, 0);
      if (this.blockListener?.(value)) this.stopped = true;
    };
    // A pin the program stops driving, or whose pull it changes, reads what holds it now.
    for (const gpio of mcu.gpio) gpio.addListener(() => this.updateInput(gpio));
    if (random) {
      const float = () => {
        for (const n of HEADER_GPIOS) this.input(n).floating = random() * SUPPLY_VOLTS;
        for (const gpio of mcu.gpio) this.updateInput(gpio);
        this.after(FLOAT_SECONDS, float);
      };
      float();
    }
    // Start as the boot ROM would, from the second-stage boot loader at the start of flash.
    mcu.core.PC = FLASH_START;
  }

  get timeSeconds(): number {
    return this.simulator.clock.nanos / 1e9;
  }

  /** How deep the Code tab's program is in main.py's calls: 1 in the program itself, 2 in a function it calls. */
  get callDepth(): number {
    return this.depth;
  }

  run(seconds: number): boolean {
    const { clock } = this.simulator;
    const { core } = this.mcu;
    const end = clock.nanos + seconds * 1e9;
    this.stopped = false;
    while (clock.nanos < end && !this.stopped) {
      // While the core waits for an event or interrupt, time goes on to whatever happens next.
      if (core.waiting) clock.tick(Math.max(1, Math.min(clock.nanosToNextAlarm || Infinity, end - clock.nanos)));
      else clock.tick((core.executeInstruction() * 1e9) / this.mcu.clkSys);
    }
    return this.stopped;
  }

  onBlock(listener: ((index: number) => boolean) | null): void {
    this.blockListener = listener;
  }

  skipWait(): void {
    this.writeWatchdog(SKIP_WAIT_AT, SKIP_WAIT);
  }

  get variablesAt(): number | null {
    return this.mcu.readUint32(VARIABLES_AT) || null;
  }

  /**
   * On the Pico, the Code tab's program reports its lines itself (debugPort.ts), so `listener` is called with each line
   * of main.py it comes to, as its "address": all of them, whatever `addresses` says. When it returns true, the program
   * writes its variables for the watch first, then run() stops, before the line runs.
   */
  onAddress(listener: ((line: number) => boolean) | null): void {
    this.lineListener = listener;
  }

  /** Asks the Code tab's program for its variables at its next line (Board.requestWatch). */
  requestWatch(): void {
    this.writeWatchdog(WATCH_ASK, 1);
  }

  private reportLine(value: number): void {
    if (value === WATCH_READY) {
      if (this.pausing) [this.pausing, this.stopped] = [false, true];
      return;
    }
    this.depth = Math.floor(value / LINE_DEPTH);
    if (this.lineListener!(value % LINE_DEPTH)) {
      this.pausing = true;
      this.requestWatch();
    }
  }

  readMemory(address: number, length: number): Uint8Array {
    return Uint8Array.from({ length }, (_, offset) => this.mcu.readUint8(address + offset));
  }

  level(pin: PinName): PinLevel {
    return LEVELS[this.gpio(pin).value];
  }

  isHigh(pin: PinName): boolean {
    return this.gpio(pin).value === GPIOPinState.High;
  }

  watch(pin: PinName, listener: (level: PinLevel) => void): () => void {
    return this.gpio(pin).addListener((state) => listener(LEVELS[state]));
  }

  drive(pin: PinName, level: boolean | null): void {
    const gpio = this.gpio(pin);
    this.input(gpio.index).driven = level ?? undefined;
    this.updateInput(gpio);
  }

  setVoltage(pin: PinName, volts: number | null): void {
    const gpio = this.gpio(pin);
    if (gpio.index < ADC_FIRST_GPIO) throw new RangeError(`Pin ${pin} is not an analog input`);
    this.input(gpio.index).volts = volts ?? undefined;
    this.updateInput(gpio);
  }

  after(seconds: number, callback: () => void): void {
    this.simulator.clock.createAlarm(callback).schedule(Math.max(1, seconds * 1e9));
  }

  addI2cDevice(address: number, device: I2cDevice): () => void {
    this.i2cDevices.set(address, device);
    this.updateI2cWires();
    return () => {
      if (this.i2cDevices.get(address) === device) this.i2cDevices.delete(address);
      for (const pin of [PICO_I2C.sda, PICO_I2C.scl]) this.updateInput(this.gpio(pin));
    };
  }

  // MicroPython's REPL over USB is the one serial port the monitor shows.
  onSerialOutput(listener: (byte: number) => void, port = 0): () => void {
    return port === 0 ? this.usb.onOutput(listener) : () => {};
  }

  sendSerial(text: string, port = 0): void {
    if (port === 0) this.usb.send(new TextEncoder().encode(text));
  }

  /**
   * Puts the I2C devices on controller `index`'s bus while the program has that controller on the pins they're wired
   * to (PICO_I2C): GP4 and GP5 are I2C0's, as are every other pair of GPIOs from GP0. Transfers complete at once, as on
   * the AVR boards. With nothing at an address, or the wrong pins, nothing answers, and MicroPython raises OSError.
   */
  private connectI2c(controller: RPI2C, index: number): void {
    const wired = () =>
      [PICO_I2C.sda, PICO_I2C.scl].every((pin) => {
        const gpio = this.gpio(pin);
        return gpio.functionSelect === FUNCTION_I2C && ((gpio.index >> 1) & 1) === index;
      });
    let device: I2cDevice | undefined;
    controller.onStart = () => controller.completeStart();
    controller.onConnect = (address, mode) => {
      device = wired() ? this.i2cDevices.get(address) : undefined;
      controller.completeConnect(device?.connect(mode === I2CMode.Read) ?? false);
    };
    controller.onWriteByte = (value) => controller.completeWrite(device?.write(value) ?? false);
    controller.onReadByte = () => controller.completeRead(device?.read() ?? 0xff);
    controller.onStop = () => {
      device?.stop();
      device = undefined;
      controller.completeStop();
    };
  }

  /**
   * With a device on the I2C bus, SDA and SCL have its pull-ups: each wire is high unless the chip drives it low, or a
   * device holds SDA low to acknowledge or send a 0, to a program working the wires bit by bit (I2cPinBus).
   */
  private updateI2cWires(): void {
    const sda = this.gpio(PICO_I2C.sda);
    const scl = this.gpio(PICO_I2C.scl);
    const drivenLow = (gpio: GPIOPin) => gpio.outputEnable && !gpio.outputValue;
    // An acknowledge holds SDA low, which the bus then sees too, so it goes round until SDA settles.
    for (let held = !this.i2cWires.holdingSda; held !== this.i2cWires.holdingSda; ) {
      held = this.i2cWires.holdingSda;
      this.i2cWires.update(!drivenLow(sda) && !held, !drivenLow(scl));
    }
    sda.setInputValue(!drivenLow(sda) && !this.i2cWires.holdingSda);
    scl.setInputValue(!drivenLow(scl));
  }

  private gpio(pin: PinName): GPIOPin {
    const gpio = this.mcu.gpio[Number(/^GP(\d+)$/.exec(pin)?.[1])];
    if (!gpio) throw new RangeError(`The Pico has no pin ${pin}`);
    return gpio;
  }

  private input(n: number): PinInput {
    let input = this.inputs.get(n);
    if (!input) this.inputs.set(n, (input = {}));
    return input;
  }

  /**
   * Sets what the pin reads: what the chip drives it to, as an output reads its own level; else what a part connects
   * it to, else the voltage a part applies, else its pull-up or pull-down, else what it floats at. An A/D input measures
   * the voltage the same way.
   */
  private updateInput(gpio: GPIOPin): void {
    if (this.i2cDevices.size && [PICO_I2C.sda, PICO_I2C.scl].includes(`GP${gpio.index}`)) return this.updateI2cWires();
    const input = this.input(gpio.index);
    const { driven, volts, floating } = input;
    const pull = gpio.pullupEnabled ? SUPPLY_VOLTS : gpio.pulldownEnabled ? 0 : undefined;
    const level = (high: boolean) => (high ? SUPPLY_VOLTS : 0);
    const at = gpio.outputEnable
      ? level(gpio.outputValue)
      : driven !== undefined
        ? level(driven)
        : (volts ?? pull ?? (this.random ? floating : 0) ?? 0);
    input.high = readsHigh(at, input.high ?? false, PICO_INPUTS);
    gpio.setInputValue(input.high);
    if (gpio.index >= ADC_FIRST_GPIO) {
      this.mcu.adc.channelValues[gpio.index - ADC_FIRST_GPIO] = Math.round((at / SUPPLY_VOLTS) * ADC_MAX);
    }
  }
}
