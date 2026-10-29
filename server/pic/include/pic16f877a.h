/*
 * PIC16F877A registers for SDCC, from the PIC16F877A datasheet (DS39582B). Each register is a variable at its data
 * address, and its bits are fields of NAMEbits: PORTBbits.RB0, INTCONbits.GIE. Most bits also have a name of their
 * own (RB0, TRISB0, GIE), as in Microchip's XC8 compiler, so code from XC8 tutorials reads the same.
 * Written by scripts/pic-registers.ts; edit that, not this file.
 */
#ifndef ENKI_PIC16F877A_H
#define ENKI_PIC16F877A_H

extern __at(0x000) __sfr INDF;
extern __at(0x001) __sfr TMR0;
extern __at(0x002) __sfr PCL;
extern __at(0x003) __sfr STATUS;
typedef union {
  struct {
    unsigned C:1;
    unsigned DC:1;
    unsigned Z:1;
    unsigned nPD:1;
    unsigned nTO:1;
    unsigned RP0:1;
    unsigned RP1:1;
    unsigned IRP:1;
  };
} __STATUSbits_t;
extern __at(0x003) volatile __STATUSbits_t STATUSbits;
#define nPD STATUSbits.nPD
#define nTO STATUSbits.nTO
#define RP0 STATUSbits.RP0
#define RP1 STATUSbits.RP1
#define IRP STATUSbits.IRP

extern __at(0x004) __sfr FSR;
extern __at(0x005) __sfr PORTA;
typedef union {
  struct {
    unsigned RA0:1;
    unsigned RA1:1;
    unsigned RA2:1;
    unsigned RA3:1;
    unsigned RA4:1;
    unsigned RA5:1;
    unsigned :1;
    unsigned :1;
  };
} __PORTAbits_t;
extern __at(0x005) volatile __PORTAbits_t PORTAbits;
#define RA0 PORTAbits.RA0
#define RA1 PORTAbits.RA1
#define RA2 PORTAbits.RA2
#define RA3 PORTAbits.RA3
#define RA4 PORTAbits.RA4
#define RA5 PORTAbits.RA5

extern __at(0x006) __sfr PORTB;
typedef union {
  struct {
    unsigned RB0:1;
    unsigned RB1:1;
    unsigned RB2:1;
    unsigned RB3:1;
    unsigned RB4:1;
    unsigned RB5:1;
    unsigned RB6:1;
    unsigned RB7:1;
  };
} __PORTBbits_t;
extern __at(0x006) volatile __PORTBbits_t PORTBbits;
#define RB0 PORTBbits.RB0
#define RB1 PORTBbits.RB1
#define RB2 PORTBbits.RB2
#define RB3 PORTBbits.RB3
#define RB4 PORTBbits.RB4
#define RB5 PORTBbits.RB5
#define RB6 PORTBbits.RB6
#define RB7 PORTBbits.RB7

extern __at(0x007) __sfr PORTC;
typedef union {
  struct {
    unsigned RC0:1;
    unsigned RC1:1;
    unsigned RC2:1;
    unsigned RC3:1;
    unsigned RC4:1;
    unsigned RC5:1;
    unsigned RC6:1;
    unsigned RC7:1;
  };
} __PORTCbits_t;
extern __at(0x007) volatile __PORTCbits_t PORTCbits;
#define RC0 PORTCbits.RC0
#define RC1 PORTCbits.RC1
#define RC2 PORTCbits.RC2
#define RC3 PORTCbits.RC3
#define RC4 PORTCbits.RC4
#define RC5 PORTCbits.RC5
#define RC6 PORTCbits.RC6
#define RC7 PORTCbits.RC7

extern __at(0x008) __sfr PORTD;
typedef union {
  struct {
    unsigned RD0:1;
    unsigned RD1:1;
    unsigned RD2:1;
    unsigned RD3:1;
    unsigned RD4:1;
    unsigned RD5:1;
    unsigned RD6:1;
    unsigned RD7:1;
  };
} __PORTDbits_t;
extern __at(0x008) volatile __PORTDbits_t PORTDbits;
#define RD0 PORTDbits.RD0
#define RD1 PORTDbits.RD1
#define RD2 PORTDbits.RD2
#define RD3 PORTDbits.RD3
#define RD4 PORTDbits.RD4
#define RD5 PORTDbits.RD5
#define RD6 PORTDbits.RD6
#define RD7 PORTDbits.RD7

extern __at(0x009) __sfr PORTE;
typedef union {
  struct {
    unsigned RE0:1;
    unsigned RE1:1;
    unsigned RE2:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
  };
} __PORTEbits_t;
extern __at(0x009) volatile __PORTEbits_t PORTEbits;
#define RE0 PORTEbits.RE0
#define RE1 PORTEbits.RE1
#define RE2 PORTEbits.RE2

extern __at(0x00A) __sfr PCLATH;
extern __at(0x00B) __sfr INTCON;
typedef union {
  struct {
    unsigned RBIF:1;
    unsigned INTF:1;
    unsigned TMR0IF:1;
    unsigned RBIE:1;
    unsigned INTE:1;
    unsigned TMR0IE:1;
    unsigned PEIE:1;
    unsigned GIE:1;
  };
} __INTCONbits_t;
extern __at(0x00B) volatile __INTCONbits_t INTCONbits;
#define RBIF INTCONbits.RBIF
#define INTF INTCONbits.INTF
#define TMR0IF INTCONbits.TMR0IF
#define RBIE INTCONbits.RBIE
#define INTE INTCONbits.INTE
#define TMR0IE INTCONbits.TMR0IE
#define PEIE INTCONbits.PEIE
#define GIE INTCONbits.GIE

extern __at(0x00C) __sfr PIR1;
typedef union {
  struct {
    unsigned TMR1IF:1;
    unsigned TMR2IF:1;
    unsigned CCP1IF:1;
    unsigned SSPIF:1;
    unsigned TXIF:1;
    unsigned RCIF:1;
    unsigned ADIF:1;
    unsigned PSPIF:1;
  };
} __PIR1bits_t;
extern __at(0x00C) volatile __PIR1bits_t PIR1bits;
#define TMR1IF PIR1bits.TMR1IF
#define TMR2IF PIR1bits.TMR2IF
#define CCP1IF PIR1bits.CCP1IF
#define SSPIF PIR1bits.SSPIF
#define TXIF PIR1bits.TXIF
#define RCIF PIR1bits.RCIF
#define ADIF PIR1bits.ADIF
#define PSPIF PIR1bits.PSPIF

extern __at(0x00D) __sfr PIR2;
typedef union {
  struct {
    unsigned CCP2IF:1;
    unsigned :1;
    unsigned :1;
    unsigned BCLIF:1;
    unsigned EEIF:1;
    unsigned :1;
    unsigned CMIF:1;
    unsigned :1;
  };
} __PIR2bits_t;
extern __at(0x00D) volatile __PIR2bits_t PIR2bits;
#define CCP2IF PIR2bits.CCP2IF
#define BCLIF PIR2bits.BCLIF
#define EEIF PIR2bits.EEIF
#define CMIF PIR2bits.CMIF

extern __at(0x00E) __sfr TMR1L;
extern __at(0x00F) __sfr TMR1H;
extern __at(0x010) __sfr T1CON;
typedef union {
  struct {
    unsigned TMR1ON:1;
    unsigned TMR1CS:1;
    unsigned nT1SYNC:1;
    unsigned T1OSCEN:1;
    unsigned T1CKPS0:1;
    unsigned T1CKPS1:1;
    unsigned :1;
    unsigned :1;
  };
} __T1CONbits_t;
extern __at(0x010) volatile __T1CONbits_t T1CONbits;
#define TMR1ON T1CONbits.TMR1ON
#define TMR1CS T1CONbits.TMR1CS
#define nT1SYNC T1CONbits.nT1SYNC
#define T1OSCEN T1CONbits.T1OSCEN
#define T1CKPS0 T1CONbits.T1CKPS0
#define T1CKPS1 T1CONbits.T1CKPS1

extern __at(0x011) __sfr TMR2;
extern __at(0x012) __sfr T2CON;
typedef union {
  struct {
    unsigned T2CKPS0:1;
    unsigned T2CKPS1:1;
    unsigned TMR2ON:1;
    unsigned TOUTPS0:1;
    unsigned TOUTPS1:1;
    unsigned TOUTPS2:1;
    unsigned TOUTPS3:1;
    unsigned :1;
  };
} __T2CONbits_t;
extern __at(0x012) volatile __T2CONbits_t T2CONbits;
#define T2CKPS0 T2CONbits.T2CKPS0
#define T2CKPS1 T2CONbits.T2CKPS1
#define TMR2ON T2CONbits.TMR2ON
#define TOUTPS0 T2CONbits.TOUTPS0
#define TOUTPS1 T2CONbits.TOUTPS1
#define TOUTPS2 T2CONbits.TOUTPS2
#define TOUTPS3 T2CONbits.TOUTPS3

extern __at(0x013) __sfr SSPBUF;
extern __at(0x014) __sfr SSPCON;
typedef union {
  struct {
    unsigned SSPM0:1;
    unsigned SSPM1:1;
    unsigned SSPM2:1;
    unsigned SSPM3:1;
    unsigned CKP:1;
    unsigned SSPEN:1;
    unsigned SSPOV:1;
    unsigned WCOL:1;
  };
} __SSPCONbits_t;
extern __at(0x014) volatile __SSPCONbits_t SSPCONbits;
#define SSPM0 SSPCONbits.SSPM0
#define SSPM1 SSPCONbits.SSPM1
#define SSPM2 SSPCONbits.SSPM2
#define SSPM3 SSPCONbits.SSPM3
#define CKP SSPCONbits.CKP
#define SSPEN SSPCONbits.SSPEN
#define SSPOV SSPCONbits.SSPOV
#define WCOL SSPCONbits.WCOL

extern __at(0x015) __sfr CCPR1L;
extern __at(0x016) __sfr CCPR1H;
extern __at(0x017) __sfr CCP1CON;
typedef union {
  struct {
    unsigned CCP1M0:1;
    unsigned CCP1M1:1;
    unsigned CCP1M2:1;
    unsigned CCP1M3:1;
    unsigned CCP1Y:1;
    unsigned CCP1X:1;
    unsigned :1;
    unsigned :1;
  };
} __CCP1CONbits_t;
extern __at(0x017) volatile __CCP1CONbits_t CCP1CONbits;
#define CCP1M0 CCP1CONbits.CCP1M0
#define CCP1M1 CCP1CONbits.CCP1M1
#define CCP1M2 CCP1CONbits.CCP1M2
#define CCP1M3 CCP1CONbits.CCP1M3
#define CCP1Y CCP1CONbits.CCP1Y
#define CCP1X CCP1CONbits.CCP1X

extern __at(0x018) __sfr RCSTA;
typedef union {
  struct {
    unsigned RX9D:1;
    unsigned OERR:1;
    unsigned FERR:1;
    unsigned ADDEN:1;
    unsigned CREN:1;
    unsigned SREN:1;
    unsigned RX9:1;
    unsigned SPEN:1;
  };
} __RCSTAbits_t;
extern __at(0x018) volatile __RCSTAbits_t RCSTAbits;
#define RX9D RCSTAbits.RX9D
#define OERR RCSTAbits.OERR
#define FERR RCSTAbits.FERR
#define ADDEN RCSTAbits.ADDEN
#define CREN RCSTAbits.CREN
#define SREN RCSTAbits.SREN
#define RX9 RCSTAbits.RX9
#define SPEN RCSTAbits.SPEN

extern __at(0x019) __sfr TXREG;
extern __at(0x01A) __sfr RCREG;
extern __at(0x01B) __sfr CCPR2L;
extern __at(0x01C) __sfr CCPR2H;
extern __at(0x01D) __sfr CCP2CON;
typedef union {
  struct {
    unsigned CCP2M0:1;
    unsigned CCP2M1:1;
    unsigned CCP2M2:1;
    unsigned CCP2M3:1;
    unsigned CCP2Y:1;
    unsigned CCP2X:1;
    unsigned :1;
    unsigned :1;
  };
} __CCP2CONbits_t;
extern __at(0x01D) volatile __CCP2CONbits_t CCP2CONbits;
#define CCP2M0 CCP2CONbits.CCP2M0
#define CCP2M1 CCP2CONbits.CCP2M1
#define CCP2M2 CCP2CONbits.CCP2M2
#define CCP2M3 CCP2CONbits.CCP2M3
#define CCP2Y CCP2CONbits.CCP2Y
#define CCP2X CCP2CONbits.CCP2X

extern __at(0x01E) __sfr ADRESH;
extern __at(0x01F) __sfr ADCON0;
typedef union {
  struct {
    unsigned ADON:1;
    unsigned :1;
    unsigned GO_DONE:1;
    unsigned CHS0:1;
    unsigned CHS1:1;
    unsigned CHS2:1;
    unsigned ADCS0:1;
    unsigned ADCS1:1;
  };
} __ADCON0bits_t;
extern __at(0x01F) volatile __ADCON0bits_t ADCON0bits;
#define ADON ADCON0bits.ADON
#define GO_DONE ADCON0bits.GO_DONE
#define CHS0 ADCON0bits.CHS0
#define CHS1 ADCON0bits.CHS1
#define CHS2 ADCON0bits.CHS2
#define ADCS0 ADCON0bits.ADCS0
#define ADCS1 ADCON0bits.ADCS1

extern __at(0x081) __sfr OPTION_REG;
typedef union {
  struct {
    unsigned PS0:1;
    unsigned PS1:1;
    unsigned PS2:1;
    unsigned PSA:1;
    unsigned T0SE:1;
    unsigned T0CS:1;
    unsigned INTEDG:1;
    unsigned nRBPU:1;
  };
} __OPTION_REGbits_t;
extern __at(0x081) volatile __OPTION_REGbits_t OPTION_REGbits;
#define PS0 OPTION_REGbits.PS0
#define PS1 OPTION_REGbits.PS1
#define PS2 OPTION_REGbits.PS2
#define PSA OPTION_REGbits.PSA
#define T0SE OPTION_REGbits.T0SE
#define T0CS OPTION_REGbits.T0CS
#define INTEDG OPTION_REGbits.INTEDG
#define nRBPU OPTION_REGbits.nRBPU

extern __at(0x085) __sfr TRISA;
typedef union {
  struct {
    unsigned TRISA0:1;
    unsigned TRISA1:1;
    unsigned TRISA2:1;
    unsigned TRISA3:1;
    unsigned TRISA4:1;
    unsigned TRISA5:1;
    unsigned :1;
    unsigned :1;
  };
} __TRISAbits_t;
extern __at(0x085) volatile __TRISAbits_t TRISAbits;
#define TRISA0 TRISAbits.TRISA0
#define TRISA1 TRISAbits.TRISA1
#define TRISA2 TRISAbits.TRISA2
#define TRISA3 TRISAbits.TRISA3
#define TRISA4 TRISAbits.TRISA4
#define TRISA5 TRISAbits.TRISA5

extern __at(0x086) __sfr TRISB;
typedef union {
  struct {
    unsigned TRISB0:1;
    unsigned TRISB1:1;
    unsigned TRISB2:1;
    unsigned TRISB3:1;
    unsigned TRISB4:1;
    unsigned TRISB5:1;
    unsigned TRISB6:1;
    unsigned TRISB7:1;
  };
} __TRISBbits_t;
extern __at(0x086) volatile __TRISBbits_t TRISBbits;
#define TRISB0 TRISBbits.TRISB0
#define TRISB1 TRISBbits.TRISB1
#define TRISB2 TRISBbits.TRISB2
#define TRISB3 TRISBbits.TRISB3
#define TRISB4 TRISBbits.TRISB4
#define TRISB5 TRISBbits.TRISB5
#define TRISB6 TRISBbits.TRISB6
#define TRISB7 TRISBbits.TRISB7

extern __at(0x087) __sfr TRISC;
typedef union {
  struct {
    unsigned TRISC0:1;
    unsigned TRISC1:1;
    unsigned TRISC2:1;
    unsigned TRISC3:1;
    unsigned TRISC4:1;
    unsigned TRISC5:1;
    unsigned TRISC6:1;
    unsigned TRISC7:1;
  };
} __TRISCbits_t;
extern __at(0x087) volatile __TRISCbits_t TRISCbits;
#define TRISC0 TRISCbits.TRISC0
#define TRISC1 TRISCbits.TRISC1
#define TRISC2 TRISCbits.TRISC2
#define TRISC3 TRISCbits.TRISC3
#define TRISC4 TRISCbits.TRISC4
#define TRISC5 TRISCbits.TRISC5
#define TRISC6 TRISCbits.TRISC6
#define TRISC7 TRISCbits.TRISC7

extern __at(0x088) __sfr TRISD;
typedef union {
  struct {
    unsigned TRISD0:1;
    unsigned TRISD1:1;
    unsigned TRISD2:1;
    unsigned TRISD3:1;
    unsigned TRISD4:1;
    unsigned TRISD5:1;
    unsigned TRISD6:1;
    unsigned TRISD7:1;
  };
} __TRISDbits_t;
extern __at(0x088) volatile __TRISDbits_t TRISDbits;
#define TRISD0 TRISDbits.TRISD0
#define TRISD1 TRISDbits.TRISD1
#define TRISD2 TRISDbits.TRISD2
#define TRISD3 TRISDbits.TRISD3
#define TRISD4 TRISDbits.TRISD4
#define TRISD5 TRISDbits.TRISD5
#define TRISD6 TRISDbits.TRISD6
#define TRISD7 TRISDbits.TRISD7

extern __at(0x089) __sfr TRISE;
typedef union {
  struct {
    unsigned TRISE0:1;
    unsigned TRISE1:1;
    unsigned TRISE2:1;
    unsigned :1;
    unsigned PSPMODE:1;
    unsigned IBOV:1;
    unsigned OBF:1;
    unsigned IBF:1;
  };
} __TRISEbits_t;
extern __at(0x089) volatile __TRISEbits_t TRISEbits;
#define TRISE0 TRISEbits.TRISE0
#define TRISE1 TRISEbits.TRISE1
#define TRISE2 TRISEbits.TRISE2
#define PSPMODE TRISEbits.PSPMODE
#define IBOV TRISEbits.IBOV
#define OBF TRISEbits.OBF
#define IBF TRISEbits.IBF

extern __at(0x08C) __sfr PIE1;
typedef union {
  struct {
    unsigned TMR1IE:1;
    unsigned TMR2IE:1;
    unsigned CCP1IE:1;
    unsigned SSPIE:1;
    unsigned TXIE:1;
    unsigned RCIE:1;
    unsigned ADIE:1;
    unsigned PSPIE:1;
  };
} __PIE1bits_t;
extern __at(0x08C) volatile __PIE1bits_t PIE1bits;
#define TMR1IE PIE1bits.TMR1IE
#define TMR2IE PIE1bits.TMR2IE
#define CCP1IE PIE1bits.CCP1IE
#define SSPIE PIE1bits.SSPIE
#define TXIE PIE1bits.TXIE
#define RCIE PIE1bits.RCIE
#define ADIE PIE1bits.ADIE
#define PSPIE PIE1bits.PSPIE

extern __at(0x08D) __sfr PIE2;
typedef union {
  struct {
    unsigned CCP2IE:1;
    unsigned :1;
    unsigned :1;
    unsigned BCLIE:1;
    unsigned EEIE:1;
    unsigned :1;
    unsigned CMIE:1;
    unsigned :1;
  };
} __PIE2bits_t;
extern __at(0x08D) volatile __PIE2bits_t PIE2bits;
#define CCP2IE PIE2bits.CCP2IE
#define BCLIE PIE2bits.BCLIE
#define EEIE PIE2bits.EEIE
#define CMIE PIE2bits.CMIE

extern __at(0x08E) __sfr PCON;
typedef union {
  struct {
    unsigned nBOR:1;
    unsigned nPOR:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
  };
} __PCONbits_t;
extern __at(0x08E) volatile __PCONbits_t PCONbits;
#define nBOR PCONbits.nBOR
#define nPOR PCONbits.nPOR

extern __at(0x091) __sfr SSPCON2;
typedef union {
  struct {
    unsigned SEN:1;
    unsigned RSEN:1;
    unsigned PEN:1;
    unsigned RCEN:1;
    unsigned ACKEN:1;
    unsigned ACKDT:1;
    unsigned ACKSTAT:1;
    unsigned GCEN:1;
  };
} __SSPCON2bits_t;
extern __at(0x091) volatile __SSPCON2bits_t SSPCON2bits;
#define SEN SSPCON2bits.SEN
#define RSEN SSPCON2bits.RSEN
#define PEN SSPCON2bits.PEN
#define RCEN SSPCON2bits.RCEN
#define ACKEN SSPCON2bits.ACKEN
#define ACKDT SSPCON2bits.ACKDT
#define ACKSTAT SSPCON2bits.ACKSTAT
#define GCEN SSPCON2bits.GCEN

extern __at(0x092) __sfr PR2;
extern __at(0x093) __sfr SSPADD;
extern __at(0x094) __sfr SSPSTAT;
typedef union {
  struct {
    unsigned BF:1;
    unsigned UA:1;
    unsigned R_nW:1;
    unsigned S:1;
    unsigned P:1;
    unsigned D_nA:1;
    unsigned CKE:1;
    unsigned SMP:1;
  };
} __SSPSTATbits_t;
extern __at(0x094) volatile __SSPSTATbits_t SSPSTATbits;
#define R_nW SSPSTATbits.R_nW
#define D_nA SSPSTATbits.D_nA
#define CKE SSPSTATbits.CKE
#define SMP SSPSTATbits.SMP

extern __at(0x098) __sfr TXSTA;
typedef union {
  struct {
    unsigned TX9D:1;
    unsigned TRMT:1;
    unsigned BRGH:1;
    unsigned :1;
    unsigned SYNC:1;
    unsigned TXEN:1;
    unsigned TX9:1;
    unsigned CSRC:1;
  };
} __TXSTAbits_t;
extern __at(0x098) volatile __TXSTAbits_t TXSTAbits;
#define TX9D TXSTAbits.TX9D
#define TRMT TXSTAbits.TRMT
#define BRGH TXSTAbits.BRGH
#define SYNC TXSTAbits.SYNC
#define TXEN TXSTAbits.TXEN
#define TX9 TXSTAbits.TX9
#define CSRC TXSTAbits.CSRC

extern __at(0x099) __sfr SPBRG;
extern __at(0x09C) __sfr CMCON;
typedef union {
  struct {
    unsigned CM0:1;
    unsigned CM1:1;
    unsigned CM2:1;
    unsigned CIS:1;
    unsigned C1INV:1;
    unsigned C2INV:1;
    unsigned C1OUT:1;
    unsigned C2OUT:1;
  };
} __CMCONbits_t;
extern __at(0x09C) volatile __CMCONbits_t CMCONbits;
#define CM0 CMCONbits.CM0
#define CM1 CMCONbits.CM1
#define CM2 CMCONbits.CM2
#define CIS CMCONbits.CIS
#define C1INV CMCONbits.C1INV
#define C2INV CMCONbits.C2INV
#define C1OUT CMCONbits.C1OUT
#define C2OUT CMCONbits.C2OUT

extern __at(0x09D) __sfr CVRCON;
typedef union {
  struct {
    unsigned CVR0:1;
    unsigned CVR1:1;
    unsigned CVR2:1;
    unsigned CVR3:1;
    unsigned :1;
    unsigned CVRR:1;
    unsigned CVROE:1;
    unsigned CVREN:1;
  };
} __CVRCONbits_t;
extern __at(0x09D) volatile __CVRCONbits_t CVRCONbits;
#define CVR0 CVRCONbits.CVR0
#define CVR1 CVRCONbits.CVR1
#define CVR2 CVRCONbits.CVR2
#define CVR3 CVRCONbits.CVR3
#define CVRR CVRCONbits.CVRR
#define CVROE CVRCONbits.CVROE
#define CVREN CVRCONbits.CVREN

extern __at(0x09E) __sfr ADRESL;
extern __at(0x09F) __sfr ADCON1;
typedef union {
  struct {
    unsigned PCFG0:1;
    unsigned PCFG1:1;
    unsigned PCFG2:1;
    unsigned PCFG3:1;
    unsigned :1;
    unsigned :1;
    unsigned ADCS2:1;
    unsigned ADFM:1;
  };
} __ADCON1bits_t;
extern __at(0x09F) volatile __ADCON1bits_t ADCON1bits;
#define PCFG0 ADCON1bits.PCFG0
#define PCFG1 ADCON1bits.PCFG1
#define PCFG2 ADCON1bits.PCFG2
#define PCFG3 ADCON1bits.PCFG3
#define ADCS2 ADCON1bits.ADCS2
#define ADFM ADCON1bits.ADFM

extern __at(0x10C) __sfr EEDATA;
extern __at(0x10D) __sfr EEADR;
extern __at(0x10E) __sfr EEDATH;
extern __at(0x10F) __sfr EEADRH;
extern __at(0x18C) __sfr EECON1;
typedef union {
  struct {
    unsigned RD:1;
    unsigned WR:1;
    unsigned WREN:1;
    unsigned WRERR:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned EEPGD:1;
  };
} __EECON1bits_t;
extern __at(0x18C) volatile __EECON1bits_t EECON1bits;
#define WREN EECON1bits.WREN
#define WRERR EECON1bits.WRERR
#define EEPGD EECON1bits.EEPGD

extern __at(0x18D) __sfr EECON2;
/* Enki's debugger: code made from a flowchart in debug mode reports each block to these unimplemented registers,
 * which a real chip ignores. */
extern __at(0x095) __sfr ENKI_BLOCK_LOW;
extern __at(0x096) __sfr ENKI_BLOCK_HIGH;
extern __at(0x097) __sfr ENKI_REPORT;

/* What the chip has beyond Timer0 and its ports, for Enki's library (enki.h). */
#define ENKI_HAS_TIMER1
#define ENKI_HAS_CCP
#define ENKI_HAS_ADC
#define ENKI_HAS_MSSP
#define ENKI_HAS_USART

/*
 * The configuration word, at program address 0x2007. Combine settings with &:
 *   __code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF & _PWRTE_ON & _BOREN_OFF & _LVP_OFF;
 * A setting left out stays as on an unprogrammed chip: RC oscillator, watchdog timer on.
 */
#define _CONFIG 0x2007
#define _LP_OSC 0x3FFC
#define _XT_OSC 0x3FFD
#define _HS_OSC 0x3FFE
#define _RC_OSC 0x3FFF
#define _WDT_ON 0x3FFF
#define _WDT_OFF 0x3FFB
#define _PWRTE_ON 0x3FF7
#define _PWRTE_OFF 0x3FFF
#define _BOREN_ON 0x3FFF
#define _BOREN_OFF 0x3FBF
#define _LVP_ON 0x3FFF
#define _LVP_OFF 0x3F7F
#define _CPD_ON 0x3EFF
#define _CPD_OFF 0x3FFF
#define _WRT_OFF 0x3FFF
#define _DEBUG_ON 0x37FF
#define _DEBUG_OFF 0x3FFF
#define _CP_ON 0x1FFF
#define _CP_OFF 0x3FFF

#endif
