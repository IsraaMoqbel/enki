// Writes Enki's PIC16F877A register files for the compile server from one table: the C header programs include
// (server/pic/include/pic16f877a.h), the file that defines each register once for the linker (server/pic/registers.c),
// and the register equates SDCC's assembly output includes (server/pic/p16f877a.inc). Run with
// `npm run pic-registers` after changing the table. Addresses and bit names are from the PIC16F877A datasheet
// (DS39582B), Table 2-1 and the register descriptions; Microchip's own header files aren't used.
import { writeFileSync } from 'node:fs';

/** Name, data address, and bit names from bit 0 (null for a bit with no name). Registers without bits have []. */
const REGISTERS: [string, number, (string | null)[]][] = [
  ['INDF', 0x00, []],
  ['TMR0', 0x01, []],
  ['PCL', 0x02, []],
  ['STATUS', 0x03, ['C', 'DC', 'Z', 'nPD', 'nTO', 'RP0', 'RP1', 'IRP']],
  ['FSR', 0x04, []],
  ['PORTA', 0x05, ['RA0', 'RA1', 'RA2', 'RA3', 'RA4', 'RA5', null, null]],
  ['PORTB', 0x06, bits('RB')],
  ['PORTC', 0x07, bits('RC')],
  ['PORTD', 0x08, bits('RD')],
  ['PORTE', 0x09, ['RE0', 'RE1', 'RE2', null, null, null, null, null]],
  ['PCLATH', 0x0a, []],
  ['INTCON', 0x0b, ['RBIF', 'INTF', 'TMR0IF', 'RBIE', 'INTE', 'TMR0IE', 'PEIE', 'GIE']],
  ['PIR1', 0x0c, ['TMR1IF', 'TMR2IF', 'CCP1IF', 'SSPIF', 'TXIF', 'RCIF', 'ADIF', 'PSPIF']],
  ['PIR2', 0x0d, ['CCP2IF', null, null, 'BCLIF', 'EEIF', null, 'CMIF', null]],
  ['TMR1L', 0x0e, []],
  ['TMR1H', 0x0f, []],
  ['T1CON', 0x10, ['TMR1ON', 'TMR1CS', 'nT1SYNC', 'T1OSCEN', 'T1CKPS0', 'T1CKPS1', null, null]],
  ['TMR2', 0x11, []],
  ['T2CON', 0x12, ['T2CKPS0', 'T2CKPS1', 'TMR2ON', 'TOUTPS0', 'TOUTPS1', 'TOUTPS2', 'TOUTPS3', null]],
  ['SSPBUF', 0x13, []],
  ['SSPCON', 0x14, ['SSPM0', 'SSPM1', 'SSPM2', 'SSPM3', 'CKP', 'SSPEN', 'SSPOV', 'WCOL']],
  ['CCPR1L', 0x15, []],
  ['CCPR1H', 0x16, []],
  ['CCP1CON', 0x17, ['CCP1M0', 'CCP1M1', 'CCP1M2', 'CCP1M3', 'CCP1Y', 'CCP1X', null, null]],
  ['RCSTA', 0x18, ['RX9D', 'OERR', 'FERR', 'ADDEN', 'CREN', 'SREN', 'RX9', 'SPEN']],
  ['TXREG', 0x19, []],
  ['RCREG', 0x1a, []],
  ['CCPR2L', 0x1b, []],
  ['CCPR2H', 0x1c, []],
  ['CCP2CON', 0x1d, ['CCP2M0', 'CCP2M1', 'CCP2M2', 'CCP2M3', 'CCP2Y', 'CCP2X', null, null]],
  ['ADRESH', 0x1e, []],
  ['ADCON0', 0x1f, ['ADON', null, 'GO_DONE', 'CHS0', 'CHS1', 'CHS2', 'ADCS0', 'ADCS1']],
  ['OPTION_REG', 0x81, ['PS0', 'PS1', 'PS2', 'PSA', 'T0SE', 'T0CS', 'INTEDG', 'nRBPU']],
  ['TRISA', 0x85, [...bits('TRISA').slice(0, 6), null, null]],
  ['TRISB', 0x86, bits('TRISB')],
  ['TRISC', 0x87, bits('TRISC')],
  ['TRISD', 0x88, bits('TRISD')],
  ['TRISE', 0x89, ['TRISE0', 'TRISE1', 'TRISE2', null, 'PSPMODE', 'IBOV', 'OBF', 'IBF']],
  ['PIE1', 0x8c, ['TMR1IE', 'TMR2IE', 'CCP1IE', 'SSPIE', 'TXIE', 'RCIE', 'ADIE', 'PSPIE']],
  ['PIE2', 0x8d, ['CCP2IE', null, null, 'BCLIE', 'EEIE', null, 'CMIE', null]],
  ['PCON', 0x8e, ['nBOR', 'nPOR', null, null, null, null, null, null]],
  ['SSPCON2', 0x91, ['SEN', 'RSEN', 'PEN', 'RCEN', 'ACKEN', 'ACKDT', 'ACKSTAT', 'GCEN']],
  ['PR2', 0x92, []],
  ['SSPADD', 0x93, []],
  ['SSPSTAT', 0x94, ['BF', 'UA', 'R_nW', 'S', 'P', 'D_nA', 'CKE', 'SMP']],
  ['TXSTA', 0x98, ['TX9D', 'TRMT', 'BRGH', null, 'SYNC', 'TXEN', 'TX9', 'CSRC']],
  ['SPBRG', 0x99, []],
  ['CMCON', 0x9c, ['CM0', 'CM1', 'CM2', 'CIS', 'C1INV', 'C2INV', 'C1OUT', 'C2OUT']],
  ['CVRCON', 0x9d, ['CVR0', 'CVR1', 'CVR2', 'CVR3', null, 'CVRR', 'CVROE', 'CVREN']],
  ['ADRESL', 0x9e, []],
  ['ADCON1', 0x9f, ['PCFG0', 'PCFG1', 'PCFG2', 'PCFG3', null, null, 'ADCS2', 'ADFM']],
  ['EEDATA', 0x10c, []],
  ['EEADR', 0x10d, []],
  ['EEDATH', 0x10e, []],
  ['EEADRH', 0x10f, []],
  ['EECON1', 0x18c, ['RD', 'WR', 'WREN', 'WRERR', null, null, null, 'EEPGD']],
  ['EECON2', 0x18d, []],
];

/** Bits too short or too common to have a name of their own; they stay reachable as REGISTERbits.NAME. */
const NO_MACRO = new Set(['C', 'DC', 'Z', 'S', 'P', 'RD', 'WR', 'BF', 'UA']);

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

function bits(prefix: string): string[] {
  return Array.from({ length: 8 }, (_, bit) => `${prefix}${bit}`);
}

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
