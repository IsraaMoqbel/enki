// Writes Enki's register files for each PIC chip the compile server knows, from the tables in
// src/sim/pic/registers.ts: the C header programs include (server/pic/include/pic16f877a.h), the file that defines
// each register once for the linker (server/pic/registers-16f877a.c), and for the PIC16 chips the register equates
// SDCC's assembly output includes (server/pic/p16f877a.inc); SDCC's PIC18 output defines the registers it uses itself.
// Run with `npm run pic-registers` after changing a table. Addresses and bit names are from the chips' datasheets;
// Microchip's own header files aren't used.
import { writeFileSync } from 'node:fs';
import { PIC16F84A, PIC16F877A, type PicChip } from '../src/sim/pic/chips.ts';
import {
  NO_MACRO,
  PIC16F84A_REGISTERS,
  PIC16F877A_REGISTERS,
  PIC18F4550_REGISTERS,
  type RegisterTable,
} from '../src/sim/pic/registers.ts';
import { PIC18F4550 } from '../src/sim/pic18/chips.ts';

interface ChipFiles {
  processor: string;
  name: string;
  datasheet: string;
  registers: RegisterTable;
  /** Three unimplemented addresses for Enki's debugger (`debugPort`). */
  debugPort: number;
  /** What the chip has beyond Timer0 and its ports, as ENKI_HAS_* names for Enki's library. */
  has: string[];
  /** The header's closing comment and definitions, on setting the configuration bits. */
  config: string[];
  /** Whether gpasm needs the register equates: SDCC's PIC14 output includes them. */
  equates: boolean;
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

/** The PIC16 chips' configuration word: its address and settings, each with the bits it clears. */
function configWord(settings: [string, number][], example: string): string[] {
  return [
    '/*',
    ' * The configuration word, at program address 0x2007. Combine settings with &:',
    ` *   __code unsigned int __at(_CONFIG) config = ${example};`,
    ' * A setting left out stays as on an unprogrammed chip: RC oscillator, watchdog timer on.',
    ' */',
    '#define _CONFIG 0x2007',
    ...settings.map(([setting, value]) => `#define ${setting} 0x${value.toString(16).toUpperCase()}`),
  ];
}

/** What a PIC16 chip has, from the simulator's description of it. */
function picHas(chip: PicChip): string[] {
  return [
    ...(chip.timer1 ? ['TIMER1'] : []),
    ...(chip.ccp.length ? ['CCP'] : []),
    ...(chip.analogInputs ? ['ADC'] : []),
    ...(chip.mssp ? ['MSSP'] : []),
    ...(chip.usart ? ['USART'] : []),
  ];
}

const CHIPS: ChipFiles[] = [
  {
    processor: '16f877a',
    name: 'PIC16F877A',
    datasheet: 'DS39582B',
    registers: PIC16F877A_REGISTERS,
    debugPort: PIC16F877A.debugPort,
    has: picHas(PIC16F877A),
    // Register 14-1.
    config: configWord(
      [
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
      '_XT_OSC & _WDT_OFF & _PWRTE_ON & _BOREN_OFF & _LVP_OFF',
    ),
    equates: true,
  },
  {
    processor: '16f84a',
    name: 'PIC16F84A',
    datasheet: 'DS35007',
    registers: PIC16F84A_REGISTERS,
    debugPort: PIC16F84A.debugPort,
    has: picHas(PIC16F84A),
    // Register 6-1: code protection takes bits 13–4.
    config: configWord([...OSCILLATOR, ['_CP_ON', 0x000f], ['_CP_OFF', 0x3fff]], '_XT_OSC & _WDT_OFF & _PWRTE_ON'),
    equates: true,
  },
  {
    processor: '18f4550',
    name: 'PIC18F4550',
    datasheet: 'DS39632E',
    registers: PIC18F4550_REGISTERS,
    debugPort: PIC18F4550.debugPort,
    has: ['TIMER1', 'CCP', 'ADC', 'MSSP', 'USART'],
    // Table 25-1. gpasm knows the settings' names, as XC8 does.
    config: [
      '/*',
      ' * The configuration bytes, at program addresses 0x300000–0x30000D, set with #pragma config as in XC8:',
      ' *   #pragma config FOSC = XT_XT, WDT = OFF, LVP = OFF, PBADEN = OFF, XINST = OFF',
      ' * is a 4 MHz crystal, no watchdog timer, no low-voltage programming, PORTB digital at reset, and the standard',
      ' * instruction set, which SDCC needs. A setting left out stays as on an unprogrammed chip: an external clock',
      ' * (EC), the watchdog timer on, PORTB analog.',
      ' */',
    ],
    equates: false,
  },
];

const hex = (value: number) => `0x${value.toString(16).toUpperCase().padStart(3, '0')}`;
const GENERATED = 'Written by scripts/pic-registers.ts; edit that, not this file.';
const root = new URL('../server/pic/', import.meta.url);

for (const { processor, name, datasheet, registers, debugPort, has, config, equates } of CHIPS) {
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
  const equateLines = [`; ${name} register addresses for gpasm, from the ${name} datasheet (${datasheet}).`, `; ${GENERATED}`, ''];
  // A bit name two registers share would be defined twice, so it's left as REGISTERbits.NAME.
  const named = registers.flatMap(([, , bits, aliases = []]) => [...bits, ...aliases].filter((bit) => bit !== null));
  const shared = new Set(named.filter((bit, index) => named.indexOf(bit) !== index));

  for (const [register, address, bits, aliases] of registers) {
    header.push(`extern __at(${hex(address)}) __sfr ${register};`);
    definitions.push(`__at(${hex(address)}) __sfr ${register};`);
    equateLines.push(`${register.padEnd(12)} EQU ${hex(address)}`);
    if (!bits.length) continue;
    const fields = (names: (string | null)[]) => names.map((bit) => `    unsigned ${bit ?? ''}:1;`);
    header.push(
      'typedef union {',
      '  struct {',
      ...fields(bits),
      '  };',
      ...(aliases ? ['  struct {', ...fields(aliases), '  };'] : []),
      `} __${register}bits_t;`,
      `extern __at(${hex(address)}) volatile __${register}bits_t ${register}bits;`,
      ...[...bits, ...(aliases ?? [])]
        .filter((bit) => bit && !NO_MACRO.has(bit) && !shared.has(bit))
        .map((bit) => `#define ${bit} ${register}bits.${bit}`),
      '',
    );
    definitions.push(`__at(${hex(address)}) volatile __${register}bits_t ${register}bits;`);
  }

  // Enki's debugger listens at three unimplemented registers (PicChip.debugPort, Pic18Chip.debugPort).
  const debugRegisters: [string, number][] = [
    ['ENKI_BLOCK_LOW', debugPort],
    ['ENKI_BLOCK_HIGH', debugPort + 1],
    ['ENKI_REPORT', debugPort + 2],
  ];
  header.push(
    "/* Enki's debugger: code made from a flowchart in debug mode reports each block to these unimplemented registers,",
    ' * which a real chip ignores. */',
    ...debugRegisters.map(([register, address]) => `extern __at(${hex(address)}) __sfr ${register};`),
    '',
    "/* What the chip has beyond Timer0 and its ports, for Enki's library (enki.h). */",
    ...(has.length ? has.map((feature) => `#define ENKI_HAS_${feature}`) : ['/* Nothing more. */']),
    '',
    ...config,
    '',
    '#endif',
    '',
  );
  definitions.push(...debugRegisters.map(([register, address]) => `__at(${hex(address)}) __sfr ${register};`));

  writeFileSync(new URL(`include/pic${processor}.h`, root), header.join('\n'));
  writeFileSync(new URL(`registers-${processor}.c`, root), `${definitions.join('\n')}\n`);
  if (equates) writeFileSync(new URL(`p${processor}.inc`, root), `${equateLines.join('\n')}\n`);
  const files = [`include/pic${processor}.h`, `registers-${processor}.c`, ...(equates ? [`p${processor}.inc`] : [])];
  console.log(`Wrote ${files.map((file) => `server/pic/${file}`).join(', ')}.`);
}
