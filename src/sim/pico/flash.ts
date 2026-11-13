import type { ProgramFile } from '../../../shared/programFiles';
import { loadIntelHex, writeIntelHex } from '../intelHex';
import DEBUG_PY from './python/_enki_debug.py?raw';
import BOOT_PY from './python/boot.py?raw';
import LCD_PY from './python/lcd.py?raw';

/** Where the RP2040 sees its flash (XIP). */
export const FLASH_START = 0x1000_0000;
/** What erased flash reads. */
const ERASED = 0xff;

// MicroPython's file system on the Pico: LittleFS version 2, in the flash after its own code (its rp2 port's
// MICROPY_HW_FLASH_STORAGE_BYTES for RPI_PICO).
const FILE_SYSTEM_OFFSET = 0xa_0000;
const BLOCK_BYTES = 4096;
const BLOCKS = 352;

// A UF2 block (https://github.com/microsoft/uf2): 512 bytes, with its payload's flash address and size.
const UF2_BLOCK = 512;
const UF2_MAGIC_START0 = 0x0a32_4655;
const UF2_MAGIC_START1 = 0x9e5d_5157;
const UF2_PAYLOAD = 32;

/** Copies a UF2 file's blocks into `flash`, a byte image of the Pico's flash from FLASH_START. */
export function loadUf2(uf2: Uint8Array, flash: Uint8Array): void {
  const view = new DataView(uf2.buffer, uf2.byteOffset, uf2.byteLength);
  for (let offset = 0; offset + UF2_BLOCK <= uf2.length; offset += UF2_BLOCK) {
    if (view.getUint32(offset, true) !== UF2_MAGIC_START0 || view.getUint32(offset + 4, true) !== UF2_MAGIC_START1) {
      throw new Error(`UF2 block ${offset / UF2_BLOCK} is damaged`);
    }
    const address = view.getUint32(offset + 12, true);
    const size = view.getUint32(offset + 16, true);
    flash.set(uf2.subarray(offset + UF2_PAYLOAD, offset + UF2_PAYLOAD + size), address - FLASH_START);
  }
}

/** Copies a HEX file of the Pico's flash, at its XIP addresses (as fileSystemHex writes), into `flash`. */
export function loadFlashHex(hex: string, flash: Uint8Array): void {
  loadIntelHex(hex, (address, data) => flash.set(data, address - FLASH_START));
}

/**
 * The littlefs-wasm module (littlefs 0.1.0): littlefs compiled with Emscripten, with Emscripten's helpers for passing
 * JavaScript functions and arrays to it.
 */
export interface LittleFsModule {
  HEAPU8: Uint8Array;
  addFunction(fn: (...args: number[]) => number, signature: string): number;
  cwrap(name: string, returns: null | 'number', args: string[]): (...args: unknown[]) => number;
  _new_lfs(): number;
  _new_lfs_config(read: number, prog: number, erase: number, sync: number, blocks: number, blockBytes: number): number;
  _lfs_format(lfs: number, config: number): number;
  _lfs_mount(lfs: number, config: number): number;
  _lfs_unmount(lfs: number): number;
  _free(pointer: number): void;
}

/**
 * A MicroPython program for the Pico, as the HEX file of its file system: `main` as main.py, with the user's own
 * `files` (modules it imports) and Enki's beside it. boot.py, which MicroPython runs first: MicroPython drops what it
 * prints before the computer has opened the USB serial port, and starts USB only after boot.py, so main.py's first
 * lines would be lost; Enki's starts USB itself, then waits while the simulated computer opens the port (about 10 ms of
 * chip time). lcd.py, the LCD's driver. With `debug`, for the Code tab's program, _enki_debug.py, which boot.py then
 * imports to trace the lines of main.py and the user's files for the debugger (debugPort.ts). The user's files can't have their names
 * (fileNameProblem).
 */
export function pythonProgramHex(
  littlefs: LittleFsModule,
  main: string,
  files: readonly ProgramFile[] = [],
  debug = false,
): string {
  const own = Object.fromEntries(files.map((file) => [file.name, file.text]));
  // The debugger numbers the program's files as they're listed here (pythonLineAddress).
  const traced = ['main.py', ...files.map((file) => file.name)].map((name) => JSON.stringify(name)).join(', ');
  const enki: Record<string, string> = debug
    ? { 'boot.py': `${BOOT_PY}import _enki_debug\n_enki_debug.files([${traced}])\n`, '_enki_debug.py': DEBUG_PY }
    : { 'boot.py': BOOT_PY };
  return fileSystemHex(littlefs, { ...own, ...enki, 'lcd.py': LCD_PY, 'main.py': main });
}

/** The image littlefs works on, and the callbacks it uses to: once per module, as the module can't remove them. */
interface BlockDevice {
  image: Uint8Array;
  callbacks: [read: number, prog: number, erase: number, sync: number];
}
const devices = new WeakMap<LittleFsModule, BlockDevice>();

function blockDevice(littlefs: LittleFsModule): BlockDevice {
  const found = devices.get(littlefs);
  if (found) return found;
  const at = (block: number, offset: number) => block * BLOCK_BYTES + offset;
  // littlefs calls these to read, program and erase the image, and to sync it; 0 says each went well.
  const device: BlockDevice = {
    image: new Uint8Array(0),
    callbacks: [
      littlefs.addFunction((_config, block, offset, buffer, size) => {
        littlefs.HEAPU8.set(device.image.subarray(at(block, offset), at(block, offset) + size), buffer);
        return 0;
      }, 'iiiiii'),
      littlefs.addFunction((_config, block, offset, buffer, size) => {
        device.image.set(littlefs.HEAPU8.subarray(buffer, buffer + size), at(block, offset));
        return 0;
      }, 'iiiiii'),
      littlefs.addFunction((_config, block) => {
        device.image.fill(ERASED, at(block, 0), at(block + 1, 0));
        return 0;
      }, 'iii'),
      littlefs.addFunction(() => 0, 'ii'),
    ],
  };
  devices.set(littlefs, device);
  return device;
}

/**
 * MicroPython's file system with `files` in it (name → text), as the HEX file of the flash it takes: what MicroPython
 * finds there on boot, so it runs main.py.
 */
export function fileSystemHex(littlefs: LittleFsModule, files: Record<string, string>): string {
  const device = blockDevice(littlefs);
  const image = new Uint8Array(BLOCKS * BLOCK_BYTES).fill(ERASED);
  device.image = image;
  const config = littlefs._new_lfs_config(...device.callbacks, BLOCKS, BLOCK_BYTES);
  const lfs = littlefs._new_lfs();
  try {
    if (littlefs._lfs_format(lfs, config) || littlefs._lfs_mount(lfs, config)) throw new Error('LittleFS failed to start');
    const writeFile = littlefs.cwrap('lfs_write_file', null, ['number', 'string', 'array', 'number']);
    for (const [name, text] of Object.entries(files)) {
      const bytes = new TextEncoder().encode(text);
      writeFile(lfs, name, bytes, bytes.length);
    }
    littlefs._lfs_unmount(lfs);
  } finally {
    littlefs._free(lfs);
    littlefs._free(config);
  }
  return writeIntelHex(FLASH_START + FILE_SYSTEM_OFFSET, image, ERASED);
}
