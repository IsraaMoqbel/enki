import { digitalPin } from './basic';
import type { PartType } from './types';

// Sound travels about 343 m/s in air at 20 °C.
const SPEED_OF_SOUND = 343;
// After a trigger, the sensor sends eight 40 kHz pulses (200 µs) before it raises ECHO.
const BURST_SECONDS = 200e-6;
const MIN_TRIGGER_SECONDS = 10e-6;

export const ultrasonic: PartType = {
  kind: 'ultrasonic',
  name: 'Ultrasonic sensor (HC-SR04)',
  baseName: 'sensor',
  wiring:
    'TRIG and ECHO → pins. A 10 µs HIGH pulse on TRIG starts a reading; ECHO then stays HIGH for 58 µs per cm, which ' +
    'pulseIn measures, or time_pulse_us(echo, 1) on the Pico.',
  pins: [
    { id: 'trig', label: 'TRIG', fits: digitalPin },
    { id: 'echo', label: 'ECHO', fits: digitalPin },
  ],
  value: { initial: 100, min: 2, max: 400, unit: 'cm' },
  connect(board, part) {
    const { trig, echo } = part.pins;
    let distanceCm = 100;
    let connected = true;
    let triggerStart = Number.NaN;

    board.drive(echo, false);
    const stopWatching = board.watch(trig, (level) => {
      if (level === 'high') {
        triggerStart = board.timeSeconds;
        return;
      }
      if (!(board.timeSeconds - triggerStart >= MIN_TRIGGER_SECONDS)) return;
      triggerStart = Number.NaN;
      const roundTripSeconds = (2 * distanceCm) / 100 / SPEED_OF_SOUND;
      board.after(BURST_SECONDS, () => {
        if (!connected) return;
        board.drive(echo, true);
        board.after(roundTripSeconds, () => connected && board.drive(echo, false));
      });
    });

    return {
      setInput: (cm) => {
        distanceCm = cm;
      },
      disconnect() {
        connected = false;
        stopWatching();
        board.drive(echo, null);
      },
    };
  },
};
