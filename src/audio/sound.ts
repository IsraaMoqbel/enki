let context: AudioContext | null = null;

/** Browsers only allow sound after a click or key press, so call this from one (the Run button does). */
export function unlockSound(): void {
  context ??= new AudioContext();
  void context.resume();
}

/** Starts a quiet square wave at `frequency` Hz and returns a function that stops it. Silent until unlockSound. */
export function playTone(frequency: number): () => void {
  if (!context) return () => {};
  const oscillator = new OscillatorNode(context, { type: 'square', frequency });
  const volume = new GainNode(context, { gain: 0.05 });
  oscillator.connect(volume).connect(context.destination);
  oscillator.start();
  return () => {
    oscillator.stop();
    volume.disconnect();
  };
}
