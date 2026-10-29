import '@wokwi/elements';
import blinkHex from '../firmware/blink/blink.hex?raw';
import { useUno } from './sim/useUno';

export function App() {
  const uno = useUno(blinkHex);

  return (
    <main>
      <header>
        <h1>Enki</h1>
        <p>Arduino Uno running blink</p>
      </header>

      <section className="bench">
        <wokwi-arduino-uno led13={uno.led13} ledPower={uno.running} />
        <wokwi-led color="red" value={uno.led13} label="Pin 13" />
      </section>

      <div className="controls">
        <button onClick={uno.running ? uno.stop : uno.start}>{uno.running ? 'Stop' : 'Run'}</button>
        <span>Chip time: {uno.simSeconds.toFixed(2)} s</span>
      </div>
    </main>
  );
}
