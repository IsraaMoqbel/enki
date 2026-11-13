import littlefsWasm from 'littlefs/dist/littlefs.wasm?inline';
import { loadPicoAssets } from './assets';
import bootrom from './firmware/rp2040-bootrom-b1.bin?inline';
import micropython from './firmware/micropython-rpi-pico-v1.29.0-settrace.uf2?inline';

/** Loads the Pico's firmware and littlefs in tests, from the files themselves (inlined as data: URLs). */
export const loadPicoForTests = () => loadPicoAssets({ bootrom, micropython, littlefsWasm });
