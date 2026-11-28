import type { HidKeyboard, HidMouse } from './hid';

/** A pin's name as printed on the board, such as "13" or "A0". */
export type PinName = string;

/** What the program does with a pin: drive it high, drive it low, or leave it as an input. */
export type PinLevel = 'high' | 'low' | 'input';

export interface PinInfo {
  name: PinName;
  /** Works with digitalRead and digitalWrite. */
  digital: boolean;
  /** Works with analogRead. */
  analog: boolean;
  /** analogWrite makes a PWM signal on it. */
  pwm: boolean;
  /**
   * How Arduino code refers to the pin in digitalWrite and the like: the name itself on Arduino boards ("13", "A0"),
   * the core's pin number on bare chips (PB3 is 3 on the ATtiny85).
   */
  code: string;
  /** How Arduino code refers to the pin in analogRead, on analog pins (PB3 is A3 on the ATtiny85). */
  analogCode?: string;
  /**
   * On a chip without Arduino numbering (PIC), the Arduino Uno pin it stands in for, so switching boards keeps parts
   * and Set pin blocks in place: RB0 stands in for 2.
   */
  arduino?: string;
  /** Whether it has a pull-up for a button to GND (Arduino's INPUT_PULLUP). Left out, it has. */
  pullUp?: boolean;
}

/** A device on a board's I2C bus, such as an LCD backpack. Transfers complete instantly. */
export interface I2cDevice {
  /** The controller addressed this device to read from it (true) or write to it (false). Return false to not acknowledge. */
  connect(read: boolean): boolean;
  /** A byte from the controller. Return false to not acknowledge it. */
  write(byte: number): boolean;
  /** The next byte for the controller to read. */
  read(): number;
  /** The controller ended the transfer. */
  stop(): void;
}

/**
 * What a debug build's Waits find at the chip's debug register (GPIOR0 on an AVR, the debug port's third address on a
 * PIC) when the debugger steps over them; see Board.skipWait and codegen.ts.
 */
export const SKIP_WAIT = 2;

/** A table with 1 at each of `addresses`, to tell quickly whether the program counter is at one (see onAddress). */
export function addressMarks(addresses: readonly number[]): Uint8Array {
  const marks = new Uint8Array(addresses.reduce((last, address) => Math.max(last, address), -1) + 1);
  for (const address of addresses) marks[address] = 1;
  return marks;
}

/** A simulated board as parts see it, whatever chip it has. */
export interface Board {
  /** Pins in the board's own numbering order. */
  readonly pins: readonly PinInfo[];
  /** Chip time simulated so far. */
  readonly timeSeconds: number;
  /** Simulates the next `seconds` of chip time. Returns true if a block listener paused it early (see onBlock). */
  run(seconds: number): boolean;
  /**
   * Calls `listener` each time code made from a flowchart in debug mode reports that block `index` runs next.
   * If the listener returns true, run() stops right there. Null removes the listener.
   */
  onBlock(listener: ((index: number) => boolean) | null): void;
  /**
   * Tells code made from a flowchart in debug mode to end the Wait it's in, or the next it starts, at once rather than
   * waiting it out, as when the debugger steps over a Wait. It stops when the program reports its next block.
   */
  skipWait(): void;
  /**
   * Calls `listener` each time the program is about to run the instruction at one of `addresses` in program memory,
   * in the units of the chip's program counter (words on an AVR), as the debugger does at the lines of typed code. If
   * the listener returns true, run() stops right there, before that instruction. Null removes the listener.
   */
  onAddress(listener: ((address: number) => boolean) | null, addresses?: readonly number[]): void;
  /**
   * How deep in calls the program is: more inside a call, or an interrupt, than where it came from, as the debugger's
   * Step over and Step out need. On an AVR it counts the bytes on the stack; on a PIC, the return addresses on it.
   */
  readonly callDepth: number;
  /** Bytes of the chip's data memory, for reading variables. */
  readMemory(address: number, length: number): Uint8Array;
  /**
   * On the Pico, asks the Code tab's program to write its variables out at its next line, where variablesAt says
   * (src/sim/pico/debugPort.ts). Left out on boards whose variables the debugger reads where the compiler put them.
   */
  requestWatch?(): void;
  /**
   * Where code made from a flowchart in debug mode keeps its variables' values, on a board where that's known only as
   * the program runs: the Pico's reports it as it starts (null until then), and DebugInfo's locations count from it.
   * There too, the Code tab's program writes its variables out when asked (requestWatch). Left out on boards whose
   * compiler places the variables.
   */
  readonly variablesAt?: number | null;
  level(pin: PinName): PinLevel;
  /** Whether the program is driving `pin` high. */
  isHigh(pin: PinName): boolean;
  /** Calls `listener` each time the program changes what it does with `pin`. Returns a function that stops it. */
  watch(pin: PinName, listener: (level: PinLevel) => void): () => void;
  /**
   * Connects `pin` to 5 V (true) or ground (false). Null disconnects it, so it reads its pull-up if enabled, else it
   * floats (see BoardModel.create).
   */
  drive(pin: PinName, level: boolean | null): void;
  /**
   * Applies a voltage to an analog pin, as a knob's wiper does: the A/D measures it, and as a digital input it reads
   * HIGH from 2.5 V (src/sim/inputs.ts). Null disconnects it.
   */
  setVoltage(pin: PinName, volts: number | null): void;
  /** Calls `callback` once `seconds` more of chip time have run. */
  after(seconds: number, callback: () => void): void;
  /** Puts `device` on the I2C bus at a 7-bit address. Returns a function that removes it. Does nothing on a chip without I2C. */
  addI2cDevice(address: number, device: I2cDevice): () => void;
  /**
   * Calls `listener` with each byte the program sends from serial port `port`, as a serial monitor would get it: by
   * Arduino's number for it, 0 for Serial (the default), 1 for Serial1 and so on (BoardModel.moreSerial). Returns a
   * function that stops it. Does nothing for a port the board hasn't.
   */
  onSerialOutput(listener: (byte: number) => void, port?: number): () => void;
  /**
   * Sends `text` to the program's serial port `port` (as onSerialOutput numbers them) as UTF-8, one byte a frame's
   * time after another, as a serial monitor does.
   */
  sendSerial(text: string, port?: number): void;
  /**
   * The rate the serial monitor reads and sends at, as the computer at the other end of a USART's pins: bytes sent at
   * another rate come out as other bytes, as on a real board. Null, as it starts, matches the program's rate. Ports on
   * USB take any rate. Each port has its own, as each has its own monitor in Arduino's IDE: this sets `port`'s, or every
   * port's if no port is given.
   */
  setMonitorBaud?(baud: number | null, port?: number): void;
  /** The rate serial port `port`'s USART is set to while it's on, else null: null for a port on USB. */
  serialBaud?(port?: number): number | null;
  /**
   * On an AVR, connects the serial monitor to a SoftwareSerial port of the sketch's as port `port`: it reads `tx` and
   * sends to `rx` (see SoftwareSerialPort). Ports added this way give serialBaud from TX's bits.
   */
  addSoftwareSerial?(port: number, pins: { tx: PinName; rx: PinName }): void;
  /**
   * On a board that can be a USB keyboard (the Leonardo, with Arduino's Keyboard library), what the computer at the
   * other end of its cable has seen it type. Null until the computer finds the keyboard.
   */
  readonly keyboard?: HidKeyboard | null;
  /** Likewise, the pointer the board moves as a USB mouse (with Arduino's Mouse library). */
  readonly mouse?: HidMouse | null;
}
