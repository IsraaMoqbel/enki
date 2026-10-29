import { useEffect, useState } from 'react';
import { Uno } from './uno';

// After the tab was hidden, catch up at most this much chip time in one frame so the page doesn't freeze.
const MAX_FRAME_SECONDS = 0.05;

/** Runs `hex` on a simulated Uno in real time while `running` is true. Each start begins from reset. */
export function useUno(hex: string) {
  const [running, setRunning] = useState(false);
  const [led13, setLed13] = useState(false);
  const [simSeconds, setSimSeconds] = useState(0);

  useEffect(() => {
    if (!running) return;
    const uno = new Uno(hex);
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
  }, [hex, running]);

  return {
    running,
    led13,
    simSeconds,
    start: () => setRunning(true),
    stop: () => setRunning(false),
  };
}
