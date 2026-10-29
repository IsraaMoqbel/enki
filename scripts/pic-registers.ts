// Writes Enki's register files for each PIC chip the compile server knows, from the tables in
// src/sim/pic/registers.ts: the C header programs include (server/pic/include/pic16f877a.h), the file that defines
// each register once for the linker (server/pic/registers-16f877a.c), and the register equates SDCC's assembly output
// includes (server/pic/p16f877a.inc). Run with `npm run pic-registers` after changing a table. Addresses and bit
// names are from the chips' datasheets; Microchip's own header files aren't used.
import { writeFileSync } from 'node:fs';
import { PIC16F84A, PIC16F877A, type PicChip } from '../src/sim/pic/chips.ts';
import { NO_MACRO, PIC16F84A_REGISTERS, PIC16F877A_REGISTERS, type RegisterTable } from '../src/sim/pic/registers.ts';

interface ChipFiles {
  processor: string;
  name: string;
  datasheet: string;
  chip: PicChip;
  registers: RegisterTable;
  /** The configuration word's settings, each with the bits it clears. */
  config: [string, number][];
  /** Settings for the generated header's comment: the ones the starter program uses. */
  example: string;
}

const OSCILLATOR: [string, number][] = [
  ['_LP_OSC', 0x3ffc],
  ['_XT_OSC', 0x3ffd],
  ['_HS_OSC', 0x3ffe],
  ['_RC_OSC', 0x3fff],
  ['_WDT_ON', 0x3fff],
  ['_WDT_OFF', 0x3ffb],
  ['_PWRTE_ON', 0x3ff7],
  ['_PWRTE_OFF', 0x3fff],
];

const CHIPS: ChipFiles[] = [
  {
    processor: '16f877a',
    name: 'PIC16F877A',
    datasheet: 'DS39582B',
    chip: PIC16F877A,
    registers: PIC16F877A_REGISTERS,
    // Register 14-1.
    config: [
      ...OSCILLATOR,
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
    ],
    example: '_XT_OSC & _WDT_OFF & _PWRTE_ON & _BOREN_OFF & _LVP_OFF',
  },
  {
    processor: '16f84a',
    name: 'PIC16F84A',
    datasheet: 'DS35007',
    chip: PIC16F84A,
    registers: PIC16F84A_REGISTERS,
    // Register 6-1: code protection takes bits 13–4.
    config: [...OSCILLATOR, ['_CP_ON', 0x000f], ['_CP_OFF', 0x3fff]],
    example: '_XT_OSC & _WDT_OFF & _PWRTE_ON',
  },
];

const hex = (value: number) => `0x${value.toString(16).toUpperCase().padStart(3, '0')}`;
const GENERATED = 'Written by scripts/pic-registers.ts; edit that, not this file.';
const root = new URL('../server/pic/', import.meta.url);

for (const { processor, name, datasheet, chip, registers, config, example } of CHIPS) {
  const guard = `ENKI_PIC${processor.toUpperCase()}_H`;
  const header = [
    '/*',
    ` * ${name} registers for SDCC, from the ${name} datasheet (${datasheet}). Each register is a variable at its data`,
    ' * address, and its bits are fields of NAMEbits: PORTBbits.RB0, INTCONbits.GIE. Most bits also have a name of their',
    " * own (RB0, TRISB0, GIE), as in Microchip's XC8 compiler, so code from XC8 tutorials reads the same.",
    ` * ${GENERATED}`,
    ' */',
    `#ifndef ${guard}`,
    `#define ${guard}`,
    '',
  ];
  const definitions = [`/* Defines each register once for the linker. ${GENERATED} */`, `#include <pic${processor}.h>`, ''];
  const equates = [`; ${name} register addresses for gpasm, from the ${name} datasheet (${datasheet}).`, `; ${GENERATED}`, ''];

  for (const [register, address, names] of registers) {
    header.push(`extern __at(${hex(address)}) __sfr ${register};`);
    definitions.push(`__at(${hex(address)}) __sfr ${register};`);
    equates.push(`${register.padEnd(12)} EQU ${hex(address)}`);
    if (!names.length) continue;
    header.push(
      'typedef union {',
      '  struct {',
      ...names.map((bit) => `    unsigned ${bit ?? ''}:1;`),
      '  };',
      `} __${register}bits_t;`,
      `extern __at(${hex(address)}) volatile __${register}bits_t ${register}bits;`,
      ...names.filter((bit) => bit && !NO_MACRO.has(bit)).map((bit) => `#define ${bit} ${register}bits.${bit}`),
      '',
    );
    definitions.push(`__at(${hex(address)}) volatile __${register}bits_t ${register}bits;`);
  }

  // Enki's debugger listens at three unimplemented registers (PicChip.debugPort).
  const debugPort: [string, number][] = [
    ['ENKI_BLOCK_LOW', chip.debugPort],
    ['ENKI_BLOCK_HIGH', chip.debugPort + 1],
    ['ENKI_REPORT', chip.debugPort + 2],
  ];
  header.push(
    "/* Enki's debugger: code made from a flowchart in debug mode reports each block to these unimplemented registers,",
    ' * which a real chip ignores. */',
    ...debugPort.map(([register, address]) => `extern __at(${hex(address)}) __sfr ${register};`),
    '',
    "/* What the chip has beyond Timer0 and its ports, for Enki's library (enki.h). */",
    ...(chip.timer1 ? ['#define ENKI_HAS_TIMER1'] : ['/* Nothing more. */']),
    ...(chip.ccp.length ? ['#define ENKI_HAS_CCP'] : []),
    ...(chip.analogInputs ? ['#define ENKI_HAS_ADC'] : []),
    ...(chip.mssp ? ['#define ENKI_HAS_MSSP'] : []),
    ...(chip.usart ? ['#define ENKI_HAS_USART'] : []),
    '',
    '/*',
    ' * The configuration word, at program address 0x2007. Combine settings with &:',
    ` *   __code unsigned int __at(_CONFIG) config = ${example};`,
    ' * A setting left out stays as on an unprogrammed chip: RC oscillator, watchdog timer on.',
    ' */',
    '#define _CONFIG 0x2007',
    ...config.map(([setting, value]) => `#define ${setting} 0x${value.toString(16).toUpperCase()}`),
    '',
    '#endif',
    '',
  );
  definitions.push(...debugPort.map(([register, address]) => `__at(${hex(address)}) __sfr ${register};`));

  writeFileSync(new URL(`include/pic${processor}.h`, root), header.join('\n'));
  writeFileSync(new URL(`registers-${processor}.c`, root), `${definitions.join('\n')}\n`);
  writeFileSync(new URL(`p${processor}.inc`, root), `${equates.join('\n')}\n`);
  console.log(`Wrote server/pic/include/pic${processor}.h, registers-${processor}.c and p${processor}.inc.`);
}
