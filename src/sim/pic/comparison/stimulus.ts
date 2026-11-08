import type { PinName } from '../../board';

/**
 * Voltages on a comparison program's analog pins: from reset (`at` 0), and changes later, `at` that many instruction
 * cycles, which MPLAB X takes as 1 µs each. Without one, pins have nothing connected: 0 V in both simulators.
 */
export type Stimulus = { at: number; volts: Record<PinName, number> }[];

/**
 * The stimulus as an SCL file, which MDB's `stim` command feeds MPLAB X's simulator: each pin by its A/D channel
 * (AN0 for RA0), in whole millivolts, as SCL has no decimals.
 */
export function stimulusScl(device: string, stimulus: Stimulus, channels: readonly PinName[]): string {
  const statements: string[] = [];
  let time = 0;
  for (const { at, volts } of stimulus) {
    if (at > time) statements.push(`wait for ${at - time} us;`);
    time = Math.max(time, at);
    for (const [pin, value] of Object.entries(volts)) {
      const channel = channels.indexOf(pin);
      if (channel < 0) throw new RangeError(`${pin} isn't an analog pin on the ${device}`);
      statements.push(`AN${channel} <= ${Math.round(value * 1000)} mV;`);
    }
  }
  const process = [...statements, 'wait;'].map((statement) => `      ${statement}`);
  return [`testbench for "${device.toLowerCase()}" is`, 'begin', '  process is', '    begin', ...process]
    .concat(['    end process;', 'end testbench;', ''])
    .join('\n');
}

/**
 * Steps `cpu` until it reaches `done`, putting the stimulus's voltages on the board's pins as their time comes, before
 * the instruction that starts then.
 */
export function runWithStimulus(
  board: { cpu: { pc: number; cycles: number; step(): void }; setVoltage(pin: PinName, volts: number): void },
  stimulus: Stimulus,
  done: number,
  limit: number,
  name: string,
): void {
  const pending = [...stimulus].sort((a, b) => a.at - b.at);
  const { cpu } = board;
  for (let steps = 0; cpu.pc !== done; steps++) {
    while (pending.length && cpu.cycles / 4 >= pending[0].at) {
      for (const [pin, volts] of Object.entries(pending.shift()!.volts)) board.setVoltage(pin, volts);
    }
    if (steps === limit) throw new Error(`${name} didn't reach done in ${limit} instructions`);
    cpu.step();
  }
}
