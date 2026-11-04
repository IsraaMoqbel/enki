const DATA = 0x00;
const END_OF_FILE = 0x01;
const EXTENDED_SEGMENT_ADDRESS = 0x02;
const EXTENDED_LINEAR_ADDRESS = 0x04;
const BYTES_PER_RECORD = 16;

/**
 * Writes `bytes`, from address `start`, as an Intel HEX file that loadIntelHex reads back, leaving out records whose
 * bytes are all `erased` (what blank flash reads).
 */
export function writeIntelHex(start: number, bytes: Uint8Array, erased: number): string {
  const records: string[] = [];
  let upper = -1;
  for (let offset = 0; offset < bytes.length; offset += BYTES_PER_RECORD) {
    const chunk = [...bytes.subarray(offset, offset + BYTES_PER_RECORD)];
    if (chunk.every((byte) => byte === erased)) continue;
    const address = start + offset;
    if (address >>> 16 !== upper) {
      upper = address >>> 16;
      records.push(record(EXTENDED_LINEAR_ADDRESS, 0, [upper >> 8, upper & 0xff]));
    }
    records.push(record(DATA, address & 0xffff, chunk));
  }
  records.push(record(END_OF_FILE, 0, []));
  return `${records.join('\n')}\n`;
}

function record(type: number, address: number, data: number[]): string {
  const bytes = [data.length, address >> 8, address & 0xff, type, ...data];
  const checksum = -bytes.reduce((sum, byte) => sum + byte, 0) & 0xff;
  return `:${[...bytes, checksum].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}

/**
 * Copies the data records of an Intel HEX file into `target` (a byte image of flash), or hands each one to `target`
 * with its address. Start-address records (03, 05) are ignored: they don't affect what is in flash.
 */
export function loadIntelHex(
  source: string,
  target: Uint8Array | ((address: number, data: Uint8Array) => void),
): void {
  let base = 0;
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const where = `Intel HEX line ${index + 1}`;
    if (line[0] !== ':' || line.length % 2 === 0) throw new Error(`${where}: malformed record`);

    const bytes = new Uint8Array((line.length - 1) / 2);
    for (let i = 0; i < bytes.length; i++) {
      const byte = Number.parseInt(line.slice(1 + i * 2, 3 + i * 2), 16);
      if (Number.isNaN(byte)) throw new Error(`${where}: not hexadecimal`);
      bytes[i] = byte;
    }

    const [count, addressHigh, addressLow, type] = bytes;
    if (bytes.length !== count + 5) throw new Error(`${where}: length does not match byte count`);
    if (bytes.reduce((sum, b) => sum + b, 0) & 0xff) throw new Error(`${where}: bad checksum`);

    const data = bytes.subarray(4, 4 + count);
    switch (type) {
      case DATA: {
        const address = base + ((addressHigh << 8) | addressLow);
        if (typeof target === 'function') target(address, data);
        else target.set(data, address);
        break;
      }
      case END_OF_FILE:
        return;
      case EXTENDED_SEGMENT_ADDRESS:
        base = ((data[0] << 8) | data[1]) << 4;
        break;
      case EXTENDED_LINEAR_ADDRESS:
        base = ((data[0] << 8) | data[1]) * 0x10000;
        break;
    }
  }
}
