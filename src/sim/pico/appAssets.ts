import littlefsWasm from 'littlefs/dist/littlefs.wasm?url';
import { loadPicoAssets } from './assets';
import type { LittleFsModule } from './flash';
import bootrom from './firmware/rp2040-bootrom-b1.bin?url';
import micropython from './firmware/micropython-rpi-pico-v1.29.0-settrace.uf2?url';

let loading: Promise<LittleFsModule> | null = null;

/** Loads the Pico's firmware and littlefs the first time a Pico runs, and keeps them; a failed load is tried again. */
export function loadPico(): Promise<LittleFsModule> {
  loading ??= loadPicoAssets({ bootrom, micropython, littlefsWasm });
  loading.catch(() => (loading = null));
  return loading;
}
