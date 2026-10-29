/** A pin's name as printed on the board, such as "13" or "A0". */
export type PinName = string;

export interface PinInfo {
  name: PinName;
  /** Works with digitalRead and digitalWrite. */
  digital: boolean;
  /** Works with analogRead. */
  analog: boolean;
  /** analogWrite makes a PWM signal on it. */
  pwm: boolean;
}

/** A simulated board as parts see it, whatever chip it has. */
export interface Board {
  /** Pins in the board's own numbering order. */
  readonly pins: readonly PinInfo[];
  /** Chip time simulated so far. */
  readonly timeSeconds: number;
  /** Simulates the next `seconds` of chip time. */
  run(seconds: number): void;
  /** Whether the program is driving `pin` high. */
  isHigh(pin: PinName): boolean;
  /** Calls `listener` each time the level the program drives on `pin` changes. Returns a function that stops it. */
  watch(pin: PinName, listener: (high: boolean) => void): () => void;
  /** Connects `pin` to 5 V (true) or ground (false). Null disconnects it, so it reads its pull-up if enabled, else low. */
  drive(pin: PinName, level: boolean | null): void;
  /** Applies a voltage to an analog pin. */
  setVoltage(pin: PinName, volts: number): void;
}
