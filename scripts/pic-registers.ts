// Writes Enki's PIC16F877A register files for the compile server from one table: the C header programs include
// (server/pic/include/pic16f877a.h), the file that defines each register once for the linker (server/pic/registers.c),
// and the register equates SDCC's assembly output includes (server/pic/p16f877a.inc). Run with
// `npm run pic-registers` after changing the table. Addresses and bit names are from the PIC16F877A datasheet
// (DS39582B), Table 2-1 and the register descriptions; Microchip's own header files aren't used.
import { writeFileSync } from 'node:fs';
import { NO_MACRO, REGISTERS } from '../src/sim/pic/registers.ts';

/** The configuration word's settings (Register 14-1), each with the bits it clears. */
const CONFIG: [string, number][] = [
  ['_LP_OSC', 0x3ffc],
  ['_XT_OSC', 0x3ffd],
  ['_HS_OSC', 0x3ffe],
  ['_RC_OSC', 0x3fff],
  ['_WDT_ON', 0x3fff],
  ['_WDT_OFF', 0x3ffb],
  ['_PWRTE_ON', 0x3ff7],
  ['_PWRTE_OFF', 0x3fff],
  ['_BOREN_ON', 0x3fff],
  ['_BOREN_OFF', 0x3fbf],
  ['_LVP_ON', 0x3fff],
  ['_LVP_OFF', 0x3f7f],
  ['_CPD_ON', 0x3eff],
  ['_CPD_OFF', 0x3fff],
  ['_WRT_OFF', 0x3fff],
  ['_DEBUG_ON', 0x37ff],
  ['_DEBUG_OFF', 0x3fff],
  ['_CP_ON', 0x1fff],
  ['_CP_OFF', 0x3fff],
];


const hex = (value: number) => `0x${value.toString(16).toUpperCase().padStart(3, '0')}`;
const GENERATED = 'Written by scripts/pic-registers.ts; edit that, not this file.';

const header = [
  '/*',
  ' * PIC16F877A registers for SDCC, from the PIC16F877A datasheet (DS39582B). Each register is a variable at its data',
  ' * address, and its bits are fields of NAMEbits: PORTBbits.RB0, ADCON0bits.GO_DONE. Most bits also have a name of',
  ' * their own (RB0, TRISB0, GIE, TMR1IF), as in Microchip\'s XC8 compiler, so code from XC8 tutorials reads the same.',
  ` * ${GENERATED}`,
  ' */',
  '#ifndef ENKI_PIC16F877A_H',
  '#define ENKI_PIC16F877A_H',
  '',
];
const definitions = [`/* Defines each register once for the linker; pic16f877a.h declares them. ${GENERATED} */`, '#include <pic16f877a.h>', ''];
const equates = [`; PIC16F877A register addresses for gpasm, from the PIC16F877A datasheet (DS39582B).`, `; ${GENERATED}`, ''];

for (const [name, address, names] of REGISTERS) {
  header.push(`extern __at(${hex(address)}) __sfr ${name};`);
  definitions.push(`__at(${hex(address)}) __sfr ${name};`);
  equates.push(`${name.padEnd(12)} EQU ${hex(address)}`);
  if (!names.length) continue;
  header.push(
    'typedef union {',
    '  struct {',
    ...names.map((bit) => `    unsigned ${bit ?? ''}:1;`),
    '  };',
    `} __${name}bits_t;`,
    `extern __at(${hex(address)}) volatile __${name}bits_t ${name}bits;`,
    ...names.filter((bit) => bit && !NO_MACRO.has(bit)).map((bit) => `#define ${bit} ${name}bits.${bit}`),
    '',
  );
  definitions.push(`__at(${hex(address)}) volatile __${name}bits_t ${name}bits;`);
}

header.push(
  '',
  '/*',
  ' * The configuration word, at program address 0x2007 (Register 14-1). Combine settings with &:',
  ' *   __code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF & _PWRTE_ON & _BOREN_OFF & _LVP_OFF;',
  ' * A setting left out stays as on an unprogrammed chip: RC oscillator, watchdog timer on.',
  ' */',
  '#define _CONFIG 0x2007',
  ...CONFIG.map(([name, value]) => `#define ${name} 0x${value.toString(16).toUpperCase()}`),
  '',
  '#endif',
  '',
);

const root = new URL('../server/pic/', import.meta.url);
writeFileSync(new URL('include/pic16f877a.h', root), header.join('\n'));
writeFileSync(new URL('registers.c', root), `${definitions.join('\n')}\n`);
writeFileSync(new URL('p16f877a.inc', root), `${equates.join('\n')}\n`);
console.log('Wrote server/pic/include/pic16f877a.h, server/pic/registers.c and server/pic/p16f877a.inc.');
