// The PIC chips' registers and their bits, from their datasheets: the PIC16F877A's (DS39582B), Table 2-1, and the
// PIC16F84A's (DS35007), Table 2-1, with the register descriptions. scripts/pic-registers.ts writes the compile
// server's C headers from them, and flowchart variables can't take their names.

/** Name, data address, and bit names from bit 0 (null for a bit with no name). Registers without bits have []. */
export type RegisterTable = [string, number, (string | null)[]][];

export const PIC16F877A_REGISTERS: RegisterTable = [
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
export const NO_MACRO = new Set(['C', 'DC', 'Z', 'S', 'P', 'RD', 'WR', 'BF', 'UA']);

function bits(prefix: string): string[] {
  return Array.from({ length: 8 }, (_, bit) => `${prefix}${bit}`);
}

export const PIC16F84A_REGISTERS: RegisterTable = [
  ['INDF', 0x00, []],
  ['TMR0', 0x01, []],
  ['PCL', 0x02, []],
  ['STATUS', 0x03, ['C', 'DC', 'Z', 'nPD', 'nTO', 'RP0', 'RP1', 'IRP']],
  ['FSR', 0x04, []],
  ['PORTA', 0x05, ['RA0', 'RA1', 'RA2', 'RA3', 'RA4', null, null, null]],
  ['PORTB', 0x06, bits('RB')],
  ['EEDATA', 0x08, []],
  ['EEADR', 0x09, []],
  ['PCLATH', 0x0a, []],
  ['INTCON', 0x0b, ['RBIF', 'INTF', 'TMR0IF', 'RBIE', 'INTE', 'TMR0IE', 'EEIE', 'GIE']],
  ['OPTION_REG', 0x81, ['PS0', 'PS1', 'PS2', 'PSA', 'T0SE', 'T0CS', 'INTEDG', 'nRBPU']],
  ['TRISA', 0x85, [...bits('TRISA').slice(0, 5), null, null, null]],
  ['TRISB', 0x86, bits('TRISB')],
  ['EECON1', 0x88, ['RD', 'WR', 'WREN', 'WRERR', 'EEIF', null, null, null]],
  ['EECON2', 0x89, []],
];

/** Every name the C headers give programs: registers, their NAMEbits unions, and the bits with a name of their own. */
export const REGISTER_NAMES: ReadonlySet<string> = new Set(
  [...PIC16F877A_REGISTERS, ...PIC16F84A_REGISTERS].flatMap(([name, , bits]) => [
    name,
    ...(bits.length ? [`${name}bits`] : []),
    ...bits.filter((bit): bit is string => bit !== null && !NO_MACRO.has(bit)),
  ]),
);
