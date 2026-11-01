import type { PartConfig } from '../parts/types';
import type { VariableValue } from '../sim/flowchartDebugger';
import { expressionsOf } from './codegen';
import { namesIn, parseExpression } from './expression';
import { allBlocks, type Flowchart } from './model';
import { PART_CODE } from './partCode';

/**
 * The part readings the flowchart uses, such as knob1.position, each with what it gives now: worked out from its part's
 * input, so a knob turned while paused shows what the next block will read.
 */
export function readingsNow(
  chart: Flowchart,
  parts: readonly PartConfig[],
  inputs: Record<string, number>,
): { name: string; value: VariableValue }[] {
  const partsByName = new Map(parts.map((part) => [part.name, part]));
  const names = new Set(
    allBlocks(chart).flatMap(({ block }) =>
      expressionsOf(block).flatMap((text) => {
        const parsed = parseExpression(text);
        return parsed.ok ? namesIn(parsed.expression).names.filter((name) => name.includes('.')) : [];
      }),
    ),
  );
  return [...names].flatMap((name) => {
    const [partName, id] = name.split('.');
    const part = partsByName.get(partName);
    const reading = part && PART_CODE[part.kind].readings.find((r) => r.id === id);
    return part && reading ? [{ name, value: reading.now(inputs[part.id]) }] : [];
  });
}
