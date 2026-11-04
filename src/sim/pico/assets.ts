import createLittleFs from 'littlefs';
import type { LittleFsModule } from './flash';
import { setPicoFirmware } from './picoBoard';

/** Where the Pico's files are: URLs the browser fetches (appAssets.ts), or data: URLs in tests (testAssets.ts). */
export interface PicoAssetUrls {
  bootrom: string;
  micropython: string;
  littlefsWasm: string;
}

/** Loads the firmware Pico boards run (setPicoFirmware), and littlefs, which builds their file systems. */
export async function loadPicoAssets(urls: PicoAssetUrls): Promise<LittleFsModule> {
  const bytes = async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Couldn’t load the Pico’s firmware (${response.status} ${response.statusText})`);
    return new Uint8Array(await response.arrayBuffer());
  };
  const [bootrom, micropython, wasm] = await Promise.all([urls.bootrom, urls.micropython, urls.littlefsWasm].map(bytes));
  // The boot ROM file is its words, low byte first.
  const view = new DataView(bootrom.buffer, bootrom.byteOffset, bootrom.byteLength);
  const words = Uint32Array.from({ length: bootrom.length / 4 }, (_, index) => view.getUint32(index * 4, true));
  setPicoFirmware({ bootrom: words, micropython });
  return (await createLittleFs({ wasmBinary: wasm })) as LittleFsModule;
}
