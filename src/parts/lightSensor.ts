import { digitalPin } from './basic';
import type { PartType } from './types';

// The photoresistor module as Wokwi models it (docs.wokwi.com/parts/wokwi-photoresistor-sensor): an LDR from AO to
// GND, 50 kΩ at 10 lux and falling as the light's 0.7th power rises (its rl10 and gamma), under a 10 kΩ resistor from
// VCC, so AO's voltage falls as the light rises. A comparator sets DO HIGH while AO is above the threshold its
// potentiometer sets, half the supply, which is about 100 lux. Volts are on the 5 V scale every board takes, which the
// Pico, on 3.3 V, scales to its own.
const RL10_OHMS = 50_000;
const GAMMA = 0.7;
const FIXED_OHMS = 10_000;
const SUPPLY_VOLTS = 5;
const THRESHOLD_VOLTS = SUPPLY_VOLTS / 2;

/** AO's voltage at `lux`. */
export function aoVolts(lux: number): number {
  const ldrOhms = RL10_OHMS * Math.pow(10 / lux, GAMMA);
  return (SUPPLY_VOLTS * ldrOhms) / (ldrOhms + FIXED_OHMS);
}

/** Whether DO is HIGH at `lux`: darker than the threshold, about 100 lux. */
export const isDark = (lux: number) => aoVolts(lux) > THRESHOLD_VOLTS;

/**
 * The light level a flowchart reads at `lux`, 0 to 1023, higher in brighter light: 1023 less what a 10-bit A/D
 * converter reads at AO, as the AVRs' and the PICs' do.
 */
export function lightLevel(lux: number): number {
  return 1023 - Math.min(Math.floor((aoVolts(lux) / SUPPLY_VOLTS) * 1024), 1023);
}

export const lightSensor: PartType = {
  kind: 'lightSensor',
  name: 'Light sensor (LDR)',
  baseName: 'light',
  wiring:
    'AO → an analog pin, DO → a pin. AO’s voltage falls as the light rises: analogRead gives 511 at 100 lux and less ' +
    'in brighter light; on the Pico, ADC(n).read_u16() on GP26–GP28. DO is HIGH while it’s darker than about 100 lux.',
  // In the order the module's header has them, after VCC and GND.
  pins: [
    { id: 'do', label: 'DO', fits: digitalPin },
    {
      id: 'ao',
      label: 'AO',
      fits: (pin) => pin.analog,
      why: (pin) => `Pin ${pin.name} can’t measure a voltage: AO needs an analog pin`,
      analog: true,
    },
  ],
  value: { initial: 500, min: 0.1, max: 100_000, unit: 'lux', stepsPerTenfold: 20 },
  connect(board, part) {
    const { do: digital, ao } = part.pins;
    let dark = false;
    return {
      setInput(lux) {
        const volts = aoVolts(lux);
        dark = volts > THRESHOLD_VOLTS;
        board.setVoltage(ao, volts);
        board.drive(digital, dark);
      },
      // The module's DO LED, which lights while DO is LOW, in the light.
      read: () => (dark ? 0 : 1),
      disconnect() {
        board.setVoltage(ao, null);
        board.drive(digital, null);
      },
    };
  },
};
