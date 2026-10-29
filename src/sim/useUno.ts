import { useEffect, useState } from 'react';
import { Uno } from './uno';

// After the tab was hidden, catch up at most this much chip time in one frame so the page doesn't freeze.
const MAX_FRAME_SECONDS = 0.05;

export interface Program {
  hex: string;
}

/** Runs `program` on a simulated Uno in real time, from reset each time a new program object is passed. Null stops it. */
export function useUno(program: Program | null) {
  const [led13, setLed13] = useState(false);
  const [simSeconds, setSimSeconds] = useState(0);

  useEffect(() => {
    if (!program) return;
    const uno = new Uno(program.hex);
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      uno.run(Math.min((now - last) / 1000, MAX_FRAME_SECONDS));
      last = now;
      setLed13(uno.isHigh(13));
      setSimSeconds(uno.timeSeconds);
      frame = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(frame);
      setLed13(false);
    };
  }, [program]);

  return { led13, simSeconds };
}
