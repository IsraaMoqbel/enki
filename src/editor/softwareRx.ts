import type { Diagnostic } from '../../shared/compileApi';
import type { ProgramFile } from '../../shared/programFiles';
import type { BoardModel } from '../sim/boards';
import { declaredPorts, position } from './sketchCode';

// A sketch's SoftwareSerial port whose RX is on a pin the Arduino core gives no pin change interrupt, on the Mega and
// the Leonardo (BoardModel.softwareRx): SoftwareSerial then never starts receiving, so the port reads nothing, as on a
// real board. It's read from the code as typed, so it finds the ports the serial monitor does (softwarePorts).

/** Warnings at each SoftwareSerial port in a sketch (`source`, and the user's own `files`) whose RX can't receive. */
export function softwareRxPins(source: string, files: readonly ProgramFile[], board: BoardModel): Diagnostic[] {
  const can = board.softwareRx;
  if (!can) return [];
  const name = board.name.replace(' (bare chip)', '');
  return declaredPorts(source, files, board).flatMap(({ port, file, code, index }) => {
    if (can.includes(port.rx)) return [];
    const message =
      `On the ${name}, SoftwareSerial can’t receive on pin ${port.rx}, which has no pin change interrupt, so ` +
      `${port.name} reads nothing. Move its RX to pin ${ranges(can)}.`;
    return [{ ...(file && { file }), ...position(code, index), severity: 'warning' as const, message }];
  });
}

/** Pins in runs where they come one after another: "10–13, 50–53 or A8–A15". */
function ranges(pins: readonly string[]): string {
  const runs: string[][] = [];
  const next = (pin: string) => pin.replace(/\d+$/, (number) => String(Number(number) + 1));
  for (const pin of pins) {
    const run = runs.at(-1);
    if (run && next(run.at(-1)!) === pin) run.push(pin);
    else runs.push([pin]);
  }
  const shown = runs.flatMap((run) => (run.length > 2 ? [`${run[0]}–${run.at(-1)}`] : run));
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} or ${shown.at(-1)}`;
}
