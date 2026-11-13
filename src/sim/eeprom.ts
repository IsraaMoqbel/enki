// A chip's data EEPROM as the app keeps it between runs (useCircuit.ts): the AVRs' (avr/eeprom.ts) and the PICs'
// (pic/eeprom.ts).

/** What an erased byte of EEPROM reads. */
export const ERASED = 0xff;

/** A data EEPROM of `bytes` as it comes: every byte erased. */
export function erasedEeprom(bytes: number): Uint8Array {
  return new Uint8Array(bytes).fill(ERASED);
}
