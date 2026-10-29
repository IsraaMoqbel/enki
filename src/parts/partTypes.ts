import { PinMonitor } from '../sim/pinMonitor';
import type { PartKind, PartType } from './types';

const led: PartType = {
  kind: 'led',
  name: 'LED',
  wiring: 'Pin → LED → resistor → GND. analogWrite dims it on ~ pins.',
  fits: (pin) => pin.digital,
  connect(board, pin) {
    const monitor = new PinMonitor(board, pin);
    return { read: () => monitor.dutyCycle(), disconnect: () => monitor.dispose() };
  },
};

const button: PartType = {
  kind: 'button',
  name: 'Push button',
  wiring: 'Pin → button → GND, so it reads LOW while pressed. Use pinMode(pin, INPUT_PULLUP).',
  fits: (pin) => pin.digital,
  connect(board, pin) {
    return {
      setInput: (pressed) => board.drive(pin, pressed ? false : null),
      disconnect: () => board.drive(pin, null),
    };
  },
};

const potentiometer: PartType = {
  kind: 'potentiometer',
  name: 'Potentiometer',
  wiring: 'Outer legs to 5 V and GND, middle leg to the pin. analogRead gives 0–1023.',
  fits: (pin) => pin.analog,
  connect(board, pin) {
    return {
      setInput: (position) => board.setVoltage(pin, (position / 1023) * 5),
      disconnect: () => board.setVoltage(pin, 0),
    };
  },
};

const buzzer: PartType = {
  kind: 'buzzer',
  name: 'Buzzer',
  wiring: 'Pin → buzzer → GND. tone(pin, frequency) plays a note.',
  fits: (pin) => pin.digital,
  connect(board, pin) {
    const monitor = new PinMonitor(board, pin);
    return { read: () => monitor.frequency(), disconnect: () => monitor.dispose() };
  },
};

export const PART_TYPES: Record<PartKind, PartType> = { led, button, potentiometer, buzzer };
