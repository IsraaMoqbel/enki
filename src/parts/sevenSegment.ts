import { PinMonitor } from '../sim/pinMonitor';
import { digitalPin } from './basic';
import type { PartType } from './types';

/** Segment pins in the order Wokwi's display takes them: A–G clockwise from the top, then the decimal point. */
export const SEGMENTS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];

export const sevenSegment: PartType = {
  kind: 'sevenSegment',
  name: 'Seven-segment display',
  baseName: 'display',
  wiring: 'Each segment pin → 220 Ω resistor → board pin. Common cathode: HIGH lights a segment. Common anode: LOW does.',
  pins: SEGMENTS.map((id) => ({ id, label: id.toUpperCase(), fits: digitalPin })),
  variants: [
    { id: 'cathode', name: 'Common cathode' },
    { id: 'anode', name: 'Common anode' },
  ],
  connect(board, part) {
    // With a common anode a segment lights only when its pin is driven LOW; an input pin leaves it dark.
    const lit = part.variant === 'anode' ? 'low' : 'high';
    const monitors = SEGMENTS.map((id) => new PinMonitor(board, part.pins[id], lit));
    return {
      read: () => monitors.map((monitor) => monitor.dutyCycle()),
      disconnect: () => monitors.forEach((monitor) => monitor.dispose()),
    };
  },
};
