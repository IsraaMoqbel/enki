import { PinMonitor } from '../sim/pinMonitor';
import { digitalPin } from './basic';
import type { PartType } from './types';

// The Servo library's pulse lengths for 0° and 180° (MIN_PULSE_WIDTH and MAX_PULSE_WIDTH in Servo.h).
const PULSE_0_DEGREES = 544e-6;
const PULSE_180_DEGREES = 2400e-6;

export const servo: PartType = {
  kind: 'servo',
  name: 'Servo motor',
  baseName: 'servo',
  wiring:
    'Signal wire → pin. With the Servo library: servo.attach(pin), then servo.write(angle). On the Pico, PWM at 50 Hz, ' +
    'with duty_ns from 544000 (0°) to 2400000 (180°).',
  pins: [{ id: 'signal', label: 'Signal', fits: digitalPin }],
  connect(board, part) {
    const monitor = new PinMonitor(board, part.pins.signal);
    // A servo holds its position between pulses, and when they stop.
    let angle = 90;
    return {
      read() {
        const pulse = monitor.lastPulseSeconds();
        // A servo ignores pulses far outside its range, such as an LED's PWM.
        if (pulse > PULSE_0_DEGREES / 2 && pulse < PULSE_180_DEGREES * 1.5) {
          const fraction = (pulse - PULSE_0_DEGREES) / (PULSE_180_DEGREES - PULSE_0_DEGREES);
          angle = Math.min(180, Math.max(0, fraction * 180));
        }
        return angle;
      },
      disconnect: () => monitor.dispose(),
    };
  },
};
