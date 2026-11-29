import type { PinInfo } from '../sim/board';
import { PinMonitor } from '../sim/pinMonitor';
import type { PartConfig, PartPin, PartType } from './types';

export const digitalPin = (pin: PinInfo) => pin.digital;
/** Why a part can't use a pin that isn't digital. */
export const notDigital = (pin: PinInfo) => `Pin ${pin.name} is an analog input only, without HIGH and LOW`;

/** The one pin of a single-pin part. */
export const SINGLE_PIN: PartPin[] = [{ id: 'pin', label: 'Pin', fits: digitalPin }];

export const led: PartType = {
  kind: 'led',
  name: 'LED',
  baseName: 'led',
  wiring: 'Pin → LED → resistor → GND. analogWrite dims it on ~ pins; on the Pico, PWM(Pin(n)).duty_u16(…) on any pin.',
  pins: [
    {
      ...SINGLE_PIN[0],
      note: (pin) => (pin.pwm ? 'PWM: it can dim' : 'No PWM: it’s on or off'),
    },
  ],
  variants: [
    { id: 'red', name: 'Red' },
    { id: 'yellow', name: 'Yellow' },
    { id: 'green', name: 'Green' },
    { id: 'blue', name: 'Blue' },
    { id: 'white', name: 'White' },
  ],
  connect(board, part) {
    const monitor = new PinMonitor(board, part.pins.pin);
    return { read: () => monitor.dutyCycle(), disconnect: () => monitor.dispose() };
  },
};

/** Whether a button is wired to 5 V, with a pull-down resistor, rather than to GND. */
export const toFiveVolts = (part: PartConfig) => part.variant === '5v';

export const button: PartType = {
  kind: 'button',
  name: 'Push button',
  baseName: 'button',
  wiring:
    'Pin → button → GND, so it reads LOW while pressed. Use pinMode(pin, INPUT_PULLUP); on a PIC, a PORTB pin with ' +
    'nRBPU = 0; on the Pico, Pin(n, Pin.IN, Pin.PULL_UP).',
  variants: [
    { id: 'gnd', name: 'Wired to GND' },
    {
      id: '5v',
      name: 'Wired to 5 V',
      wiring:
        '5 V → button → pin, and a 10 kΩ resistor from the pin to GND, so it reads HIGH while pressed. ' +
        'Use pinMode(pin, INPUT); on a PIC, any pin with its TRIS bit set; on the Pico, Pin(n, Pin.IN).',
    },
  ],
  // Wired to GND, it needs the pin's pull-up to read HIGH while released; wired to 5 V, its own resistor pulls it down.
  pins: [
    {
      id: 'pin',
      label: 'Pin',
      fits: (pin, variant) => pin.digital && (variant === '5v' || pin.pullUp !== false),
      why: (pin) =>
        pin.digital ? `Pin ${pin.name} has no pull-up. Wire the button to 5 V, in its settings, to use it` : notDigital(pin),
    },
  ],
  connect(board, part) {
    const { pin } = part.pins;
    const fiveVolts = toFiveVolts(part);
    if (fiveVolts) board.drive(pin, false);
    return {
      // Released, a button to GND leaves the pin to its pull-up, or floating without one.
      setInput: (pressed) => board.drive(pin, fiveVolts ? Boolean(pressed) : pressed ? false : null),
      disconnect: () => board.drive(pin, null),
    };
  },
};

export const potentiometer: PartType = {
  kind: 'potentiometer',
  name: 'Potentiometer',
  baseName: 'knob',
  wiring:
    'Outer legs to 5 V (3.3 V on the Pico) and GND, middle leg to the pin. analogRead gives 0–1023; on the Pico, ' +
    'ADC(n).read_u16() gives 0–65535 on GP26–GP28.',
  pins: [
    {
      id: 'pin',
      label: 'Pin',
      fits: (pin) => pin.analog,
      why: (pin) => `Pin ${pin.name} can’t measure a voltage: a knob needs an analog pin`,
      analog: true,
    },
  ],
  value: { initial: 512, min: 0, max: 1023 },
  connect(board, part) {
    const { pin } = part.pins;
    return {
      setInput: (position) => board.setVoltage(pin, (position / 1023) * 5),
      disconnect: () => board.setVoltage(pin, null),
    };
  },
};

export const buzzer: PartType = {
  kind: 'buzzer',
  name: 'Buzzer',
  baseName: 'buzzer',
  wiring: 'Pin → buzzer → GND. tone(pin, frequency) plays a note; on the Pico, PWM(Pin(n), freq=440, duty_u16=32768).',
  pins: SINGLE_PIN,
  connect(board, part) {
    const monitor = new PinMonitor(board, part.pins.pin);
    return { read: () => monitor.frequency(), disconnect: () => monitor.dispose() };
  },
};
