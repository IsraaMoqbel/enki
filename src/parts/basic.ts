import type { PinInfo } from '../sim/board';
import { PinMonitor } from '../sim/pinMonitor';
import type { PartPin, PartType } from './types';

export const digitalPin = (pin: PinInfo) => pin.digital;

/** The one pin of a single-pin part. */
export const SINGLE_PIN: PartPin[] = [{ id: 'pin', label: 'Pin', fits: digitalPin }];

export const led: PartType = {
  kind: 'led',
  name: 'LED',
  baseName: 'led',
  wiring: 'Pin → LED → resistor → GND. analogWrite dims it on ~ pins.',
  pins: SINGLE_PIN,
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

export const button: PartType = {
  kind: 'button',
  name: 'Push button',
  baseName: 'button',
  wiring: 'Pin → button → GND, so it reads LOW while pressed. Use pinMode(pin, INPUT_PULLUP); on a PIC, a PORTB pin with nRBPU = 0.',
  // It needs the pin's pull-up to read HIGH while released.
  pins: [{ id: 'pin', label: 'Pin', fits: (pin) => pin.digital && pin.pullUp !== false }],
  connect(board, part) {
    const { pin } = part.pins;
    return {
      setInput: (pressed) => board.drive(pin, pressed ? false : null),
      disconnect: () => board.drive(pin, null),
    };
  },
};

export const potentiometer: PartType = {
  kind: 'potentiometer',
  name: 'Potentiometer',
  baseName: 'knob',
  wiring: 'Outer legs to 5 V and GND, middle leg to the pin. analogRead gives 0–1023.',
  pins: [{ id: 'pin', label: 'Pin', fits: (pin) => pin.analog }],
  value: { initial: 512, min: 0, max: 1023 },
  connect(board, part) {
    const { pin } = part.pins;
    return {
      setInput: (position) => board.setVoltage(pin, (position / 1023) * 5),
      disconnect: () => board.setVoltage(pin, 0),
    };
  },
};

export const buzzer: PartType = {
  kind: 'buzzer',
  name: 'Buzzer',
  baseName: 'buzzer',
  wiring: 'Pin → buzzer → GND. tone(pin, frequency) plays a note.',
  pins: SINGLE_PIN,
  connect(board, part) {
    const monitor = new PinMonitor(board, part.pins.pin);
    return { read: () => monitor.frequency(), disconnect: () => monitor.dispose() };
  },
};
