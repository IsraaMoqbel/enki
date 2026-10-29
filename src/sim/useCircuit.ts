import { useEffect, useRef, useState } from 'react';
import type { BoardId } from '../../shared/compileApi';
import { wiringKey } from '../parts/partTypes';
import type { PartConfig, PartOutput } from '../parts/types';
import { BOARDS } from './boards';
import { Circuit } from './circuit';

// After the tab was hidden, catch up at most this much chip time in one frame so the page doesn't freeze.
const MAX_FRAME_SECONDS = 0.05;

export interface Program {
  board: BoardId;
  hex: string;
}

interface Frame {
  simSeconds: number;
  led13: boolean;
  /** What each part shows, by part id (see ConnectedPart.read). */
  outputs: ReadonlyMap<string, PartOutput>;
}

const STOPPED: Frame = { simSeconds: 0, led13: false, outputs: new Map() };

/**
 * Runs `program` in real time with `parts` connected, from reset each time a new program object is passed. Null stops it.
 * Adding, removing or moving parts rewires them without restarting the program.
 */
export function useCircuit(program: Program | null, parts: readonly PartConfig[]) {
  const [frame, setFrame] = useState<Frame>(STOPPED);
  const circuit = useRef<Circuit | null>(null);
  const latestParts = useRef(parts);

  useEffect(() => {
    latestParts.current = parts;
  });

  useEffect(() => {
    if (!program) return;
    const running = new Circuit(BOARDS[program.board].create(program.hex), latestParts.current);
    circuit.current = running;
    let last = performance.now();
    let request = requestAnimationFrame(function step(now) {
      running.board.run(Math.min((now - last) / 1000, MAX_FRAME_SECONDS));
      last = now;
      setFrame({ simSeconds: running.board.timeSeconds, led13: running.board.isHigh('13'), outputs: running.readOutputs() });
      request = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(request);
      running.disconnect();
      circuit.current = null;
      setFrame(STOPPED);
    };
  }, [program]);

  // Knob turns don't rewire: they go through setInput.
  const wiring = parts.map((part) => `${part.id}=${wiringKey(part)}`).join(' ');
  useEffect(() => {
    circuit.current?.connect(latestParts.current);
  }, [wiring]);

  return {
    ...frame,
    setInput: (partId: string, value: number) => circuit.current?.setInput(partId, value),
  };
}
