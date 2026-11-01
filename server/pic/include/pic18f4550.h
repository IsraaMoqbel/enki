/*
 * PIC18F4550 registers for SDCC, from the PIC18F4550 datasheet (DS39632E). Each register is a variable at its data
 * address, and its bits are fields of NAMEbits: PORTBbits.RB0, INTCONbits.GIE. Most bits also have a name of their
 * own (RB0, TRISB0, GIE), as in Microchip's XC8 compiler, so code from XC8 tutorials reads the same.
 * Written by scripts/pic-registers.ts; edit that, not this file.
 */
#ifndef ENKI_PIC18F4550_H
#define ENKI_PIC18F4550_H

extern __at(0xF62) __sfr SPPDATA;
extern __at(0xF63) __sfr SPPCFG;
extern __at(0xF64) __sfr SPPEPS;
extern __at(0xF65) __sfr SPPCON;
extern __at(0xF66) __sfr UFRML;
extern __at(0xF67) __sfr UFRMH;
extern __at(0xF68) __sfr UIR;
extern __at(0xF69) __sfr UIE;
extern __at(0xF6A) __sfr UEIR;
extern __at(0xF6B) __sfr UEIE;
extern __at(0xF6C) __sfr USTAT;
extern __at(0xF6D) __sfr UCON;
extern __at(0xF6E) __sfr UADDR;
extern __at(0xF6F) __sfr UCFG;
extern __at(0xF70) __sfr UEP0;
extern __at(0xF71) __sfr UEP1;
extern __at(0xF72) __sfr UEP2;
extern __at(0xF73) __sfr UEP3;
extern __at(0xF74) __sfr UEP4;
extern __at(0xF75) __sfr UEP5;
extern __at(0xF76) __sfr UEP6;
extern __at(0xF77) __sfr UEP7;
extern __at(0xF78) __sfr UEP8;
extern __at(0xF79) __sfr UEP9;
extern __at(0xF7A) __sfr UEP10;
extern __at(0xF7B) __sfr UEP11;
extern __at(0xF7C) __sfr UEP12;
extern __at(0xF7D) __sfr UEP13;
extern __at(0xF7E) __sfr UEP14;
extern __at(0xF7F) __sfr UEP15;
extern __at(0xF80) __sfr PORTA;
typedef union {
  struct {
    unsigned RA0:1;
    unsigned RA1:1;
    unsigned RA2:1;
    unsigned RA3:1;
    unsigned RA4:1;
    unsigned RA5:1;
    unsigned RA6:1;
    unsigned :1;
  };
} __PORTAbits_t;
extern __at(0xF80) volatile __PORTAbits_t PORTAbits;
#define RA0 PORTAbits.RA0
#define RA1 PORTAbits.RA1
#define RA2 PORTAbits.RA2
#define RA3 PORTAbits.RA3
#define RA4 PORTAbits.RA4
#define RA5 PORTAbits.RA5
#define RA6 PORTAbits.RA6

extern __at(0xF81) __sfr PORTB;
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
extern __at(0xF81) volatile __PORTBbits_t PORTBbits;
#define RB0 PORTBbits.RB0
#define RB1 PORTBbits.RB1
#define RB2 PORTBbits.RB2
#define RB3 PORTBbits.RB3
#define RB4 PORTBbits.RB4
#define RB5 PORTBbits.RB5
#define RB6 PORTBbits.RB6
#define RB7 PORTBbits.RB7

extern __at(0xF82) __sfr PORTC;
typedef union {
  struct {
    unsigned RC0:1;
    unsigned RC1:1;
    unsigned RC2:1;
    unsigned :1;
    unsigned RC4:1;
    unsigned RC5:1;
    unsigned RC6:1;
    unsigned RC7:1;
  };
} __PORTCbits_t;
extern __at(0xF82) volatile __PORTCbits_t PORTCbits;
#define RC0 PORTCbits.RC0
#define RC1 PORTCbits.RC1
#define RC2 PORTCbits.RC2
#define RC4 PORTCbits.RC4
#define RC5 PORTCbits.RC5
#define RC6 PORTCbits.RC6
#define RC7 PORTCbits.RC7

extern __at(0xF83) __sfr PORTD;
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
extern __at(0xF83) volatile __PORTDbits_t PORTDbits;
#define RD0 PORTDbits.RD0
#define RD1 PORTDbits.RD1
#define RD2 PORTDbits.RD2
#define RD3 PORTDbits.RD3
#define RD4 PORTDbits.RD4
#define RD5 PORTDbits.RD5
#define RD6 PORTDbits.RD6
#define RD7 PORTDbits.RD7

extern __at(0xF84) __sfr PORTE;
typedef union {
  struct {
    unsigned RE0:1;
    unsigned RE1:1;
    unsigned RE2:1;
    unsigned RE3:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned RDPU:1;
  };
} __PORTEbits_t;
extern __at(0xF84) volatile __PORTEbits_t PORTEbits;
#define RE0 PORTEbits.RE0
#define RE1 PORTEbits.RE1
#define RE2 PORTEbits.RE2
#define RE3 PORTEbits.RE3
#define RDPU PORTEbits.RDPU

extern __at(0xF89) __sfr LATA;
typedef union {
  struct {
    unsigned LATA0:1;
    unsigned LATA1:1;
    unsigned LATA2:1;
    unsigned LATA3:1;
    unsigned LATA4:1;
    unsigned LATA5:1;
    unsigned LATA6:1;
    unsigned :1;
  };
} __LATAbits_t;
extern __at(0xF89) volatile __LATAbits_t LATAbits;
#define LATA0 LATAbits.LATA0
#define LATA1 LATAbits.LATA1
#define LATA2 LATAbits.LATA2
#define LATA3 LATAbits.LATA3
#define LATA4 LATAbits.LATA4
#define LATA5 LATAbits.LATA5
#define LATA6 LATAbits.LATA6

extern __at(0xF8A) __sfr LATB;
typedef union {
  struct {
    unsigned LATB0:1;
    unsigned LATB1:1;
    unsigned LATB2:1;
    unsigned LATB3:1;
    unsigned LATB4:1;
    unsigned LATB5:1;
    unsigned LATB6:1;
    unsigned LATB7:1;
  };
} __LATBbits_t;
extern __at(0xF8A) volatile __LATBbits_t LATBbits;
#define LATB0 LATBbits.LATB0
#define LATB1 LATBbits.LATB1
#define LATB2 LATBbits.LATB2
#define LATB3 LATBbits.LATB3
#define LATB4 LATBbits.LATB4
#define LATB5 LATBbits.LATB5
#define LATB6 LATBbits.LATB6
#define LATB7 LATBbits.LATB7

extern __at(0xF8B) __sfr LATC;
typedef union {
  struct {
    unsigned LATC0:1;
    unsigned LATC1:1;
    unsigned LATC2:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned LATC6:1;
    unsigned LATC7:1;
  };
} __LATCbits_t;
extern __at(0xF8B) volatile __LATCbits_t LATCbits;
#define LATC0 LATCbits.LATC0
#define LATC1 LATCbits.LATC1
#define LATC2 LATCbits.LATC2
#define LATC6 LATCbits.LATC6
#define LATC7 LATCbits.LATC7

extern __at(0xF8C) __sfr LATD;
typedef union {
  struct {
    unsigned LATD0:1;
    unsigned LATD1:1;
    unsigned LATD2:1;
    unsigned LATD3:1;
    unsigned LATD4:1;
    unsigned LATD5:1;
    unsigned LATD6:1;
    unsigned LATD7:1;
  };
} __LATDbits_t;
extern __at(0xF8C) volatile __LATDbits_t LATDbits;
#define LATD0 LATDbits.LATD0
#define LATD1 LATDbits.LATD1
#define LATD2 LATDbits.LATD2
#define LATD3 LATDbits.LATD3
#define LATD4 LATDbits.LATD4
#define LATD5 LATDbits.LATD5
#define LATD6 LATDbits.LATD6
#define LATD7 LATDbits.LATD7

extern __at(0xF8D) __sfr LATE;
typedef union {
  struct {
    unsigned LATE0:1;
    unsigned LATE1:1;
    unsigned LATE2:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
  };
} __LATEbits_t;
extern __at(0xF8D) volatile __LATEbits_t LATEbits;
#define LATE0 LATEbits.LATE0
#define LATE1 LATEbits.LATE1
#define LATE2 LATEbits.LATE2

extern __at(0xF92) __sfr TRISA;
typedef union {
  struct {
    unsigned TRISA0:1;
    unsigned TRISA1:1;
    unsigned TRISA2:1;
    unsigned TRISA3:1;
    unsigned TRISA4:1;
    unsigned TRISA5:1;
    unsigned TRISA6:1;
    unsigned :1;
  };
} __TRISAbits_t;
extern __at(0xF92) volatile __TRISAbits_t TRISAbits;
#define TRISA0 TRISAbits.TRISA0
#define TRISA1 TRISAbits.TRISA1
#define TRISA2 TRISAbits.TRISA2
#define TRISA3 TRISAbits.TRISA3
#define TRISA4 TRISAbits.TRISA4
#define TRISA5 TRISAbits.TRISA5
#define TRISA6 TRISAbits.TRISA6

extern __at(0xF93) __sfr TRISB;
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
extern __at(0xF93) volatile __TRISBbits_t TRISBbits;
#define TRISB0 TRISBbits.TRISB0
#define TRISB1 TRISBbits.TRISB1
#define TRISB2 TRISBbits.TRISB2
#define TRISB3 TRISBbits.TRISB3
#define TRISB4 TRISBbits.TRISB4
#define TRISB5 TRISBbits.TRISB5
#define TRISB6 TRISBbits.TRISB6
#define TRISB7 TRISBbits.TRISB7

extern __at(0xF94) __sfr TRISC;
typedef union {
  struct {
    unsigned TRISC0:1;
    unsigned TRISC1:1;
    unsigned TRISC2:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned TRISC6:1;
    unsigned TRISC7:1;
  };
} __TRISCbits_t;
extern __at(0xF94) volatile __TRISCbits_t TRISCbits;
#define TRISC0 TRISCbits.TRISC0
#define TRISC1 TRISCbits.TRISC1
#define TRISC2 TRISCbits.TRISC2
#define TRISC6 TRISCbits.TRISC6
#define TRISC7 TRISCbits.TRISC7

extern __at(0xF95) __sfr TRISD;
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
extern __at(0xF95) volatile __TRISDbits_t TRISDbits;
#define TRISD0 TRISDbits.TRISD0
#define TRISD1 TRISDbits.TRISD1
#define TRISD2 TRISDbits.TRISD2
#define TRISD3 TRISDbits.TRISD3
#define TRISD4 TRISDbits.TRISD4
#define TRISD5 TRISDbits.TRISD5
#define TRISD6 TRISDbits.TRISD6
#define TRISD7 TRISDbits.TRISD7

extern __at(0xF96) __sfr TRISE;
typedef union {
  struct {
    unsigned TRISE0:1;
    unsigned TRISE1:1;
    unsigned TRISE2:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
  };
} __TRISEbits_t;
extern __at(0xF96) volatile __TRISEbits_t TRISEbits;
#define TRISE0 TRISEbits.TRISE0
#define TRISE1 TRISEbits.TRISE1
#define TRISE2 TRISEbits.TRISE2

extern __at(0xF9B) __sfr OSCTUNE;
typedef union {
  struct {
    unsigned TUN0:1;
    unsigned TUN1:1;
    unsigned TUN2:1;
    unsigned TUN3:1;
    unsigned TUN4:1;
    unsigned :1;
    unsigned :1;
    unsigned INTSRC:1;
  };
} __OSCTUNEbits_t;
extern __at(0xF9B) volatile __OSCTUNEbits_t OSCTUNEbits;
#define TUN0 OSCTUNEbits.TUN0
#define TUN1 OSCTUNEbits.TUN1
#define TUN2 OSCTUNEbits.TUN2
#define TUN3 OSCTUNEbits.TUN3
#define TUN4 OSCTUNEbits.TUN4
#define INTSRC OSCTUNEbits.INTSRC

extern __at(0xF9D) __sfr PIE1;
typedef union {
  struct {
    unsigned TMR1IE:1;
    unsigned TMR2IE:1;
    unsigned CCP1IE:1;
    unsigned SSPIE:1;
    unsigned TXIE:1;
    unsigned RCIE:1;
    unsigned ADIE:1;
    unsigned SPPIE:1;
  };
} __PIE1bits_t;
extern __at(0xF9D) volatile __PIE1bits_t PIE1bits;
#define TMR1IE PIE1bits.TMR1IE
#define TMR2IE PIE1bits.TMR2IE
#define CCP1IE PIE1bits.CCP1IE
#define SSPIE PIE1bits.SSPIE
#define TXIE PIE1bits.TXIE
#define RCIE PIE1bits.RCIE
#define ADIE PIE1bits.ADIE
#define SPPIE PIE1bits.SPPIE

extern __at(0xF9E) __sfr PIR1;
typedef union {
  struct {
    unsigned TMR1IF:1;
    unsigned TMR2IF:1;
    unsigned CCP1IF:1;
    unsigned SSPIF:1;
    unsigned TXIF:1;
    unsigned RCIF:1;
    unsigned ADIF:1;
    unsigned SPPIF:1;
  };
} __PIR1bits_t;
extern __at(0xF9E) volatile __PIR1bits_t PIR1bits;
#define TMR1IF PIR1bits.TMR1IF
#define TMR2IF PIR1bits.TMR2IF
#define CCP1IF PIR1bits.CCP1IF
#define SSPIF PIR1bits.SSPIF
#define TXIF PIR1bits.TXIF
#define RCIF PIR1bits.RCIF
#define ADIF PIR1bits.ADIF
#define SPPIF PIR1bits.SPPIF

extern __at(0xF9F) __sfr IPR1;
typedef union {
  struct {
    unsigned TMR1IP:1;
    unsigned TMR2IP:1;
    unsigned CCP1IP:1;
    unsigned SSPIP:1;
    unsigned TXIP:1;
    unsigned RCIP:1;
    unsigned ADIP:1;
    unsigned SPPIP:1;
  };
} __IPR1bits_t;
extern __at(0xF9F) volatile __IPR1bits_t IPR1bits;
#define TMR1IP IPR1bits.TMR1IP
#define TMR2IP IPR1bits.TMR2IP
#define CCP1IP IPR1bits.CCP1IP
#define SSPIP IPR1bits.SSPIP
#define TXIP IPR1bits.TXIP
#define RCIP IPR1bits.RCIP
#define ADIP IPR1bits.ADIP
#define SPPIP IPR1bits.SPPIP

extern __at(0xFA0) __sfr PIE2;
typedef union {
  struct {
    unsigned CCP2IE:1;
    unsigned TMR3IE:1;
    unsigned HLVDIE:1;
    unsigned BCLIE:1;
    unsigned EEIE:1;
    unsigned USBIE:1;
    unsigned CMIE:1;
    unsigned OSCFIE:1;
  };
} __PIE2bits_t;
extern __at(0xFA0) volatile __PIE2bits_t PIE2bits;
#define CCP2IE PIE2bits.CCP2IE
#define TMR3IE PIE2bits.TMR3IE
#define HLVDIE PIE2bits.HLVDIE
#define BCLIE PIE2bits.BCLIE
#define EEIE PIE2bits.EEIE
#define USBIE PIE2bits.USBIE
#define CMIE PIE2bits.CMIE
#define OSCFIE PIE2bits.OSCFIE

extern __at(0xFA1) __sfr PIR2;
typedef union {
  struct {
    unsigned CCP2IF:1;
    unsigned TMR3IF:1;
    unsigned HLVDIF:1;
    unsigned BCLIF:1;
    unsigned EEIF:1;
    unsigned USBIF:1;
    unsigned CMIF:1;
    unsigned OSCFIF:1;
  };
} __PIR2bits_t;
extern __at(0xFA1) volatile __PIR2bits_t PIR2bits;
#define CCP2IF PIR2bits.CCP2IF
#define TMR3IF PIR2bits.TMR3IF
#define HLVDIF PIR2bits.HLVDIF
#define BCLIF PIR2bits.BCLIF
#define EEIF PIR2bits.EEIF
#define USBIF PIR2bits.USBIF
#define CMIF PIR2bits.CMIF
#define OSCFIF PIR2bits.OSCFIF

extern __at(0xFA2) __sfr IPR2;
typedef union {
  struct {
    unsigned CCP2IP:1;
    unsigned TMR3IP:1;
    unsigned HLVDIP:1;
    unsigned BCLIP:1;
    unsigned EEIP:1;
    unsigned USBIP:1;
    unsigned CMIP:1;
    unsigned OSCFIP:1;
  };
} __IPR2bits_t;
extern __at(0xFA2) volatile __IPR2bits_t IPR2bits;
#define CCP2IP IPR2bits.CCP2IP
#define TMR3IP IPR2bits.TMR3IP
#define HLVDIP IPR2bits.HLVDIP
#define BCLIP IPR2bits.BCLIP
#define EEIP IPR2bits.EEIP
#define USBIP IPR2bits.USBIP
#define CMIP IPR2bits.CMIP
#define OSCFIP IPR2bits.OSCFIP

extern __at(0xFA6) __sfr EECON1;
typedef union {
  struct {
    unsigned RD:1;
    unsigned WR:1;
    unsigned WREN:1;
    unsigned WRERR:1;
    unsigned FREE:1;
    unsigned :1;
    unsigned CFGS:1;
    unsigned EEPGD:1;
  };
} __EECON1bits_t;
extern __at(0xFA6) volatile __EECON1bits_t EECON1bits;
#define WREN EECON1bits.WREN
#define WRERR EECON1bits.WRERR
#define FREE EECON1bits.FREE
#define CFGS EECON1bits.CFGS
#define EEPGD EECON1bits.EEPGD

extern __at(0xFA7) __sfr EECON2;
extern __at(0xFA8) __sfr EEDATA;
extern __at(0xFA9) __sfr EEADR;
extern __at(0xFAB) __sfr RCSTA;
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
extern __at(0xFAB) volatile __RCSTAbits_t RCSTAbits;
#define RX9D RCSTAbits.RX9D
#define OERR RCSTAbits.OERR
#define FERR RCSTAbits.FERR
#define ADDEN RCSTAbits.ADDEN
#define CREN RCSTAbits.CREN
#define SREN RCSTAbits.SREN
#define RX9 RCSTAbits.RX9
#define SPEN RCSTAbits.SPEN

extern __at(0xFAC) __sfr TXSTA;
typedef union {
  struct {
    unsigned TX9D:1;
    unsigned TRMT:1;
    unsigned BRGH:1;
    unsigned SENDB:1;
    unsigned SYNC:1;
    unsigned TXEN:1;
    unsigned TX9:1;
    unsigned CSRC:1;
  };
} __TXSTAbits_t;
extern __at(0xFAC) volatile __TXSTAbits_t TXSTAbits;
#define TX9D TXSTAbits.TX9D
#define TRMT TXSTAbits.TRMT
#define BRGH TXSTAbits.BRGH
#define SENDB TXSTAbits.SENDB
#define SYNC TXSTAbits.SYNC
#define TXEN TXSTAbits.TXEN
#define TX9 TXSTAbits.TX9
#define CSRC TXSTAbits.CSRC

extern __at(0xFAD) __sfr TXREG;
extern __at(0xFAE) __sfr RCREG;
extern __at(0xFAF) __sfr SPBRG;
extern __at(0xFB0) __sfr SPBRGH;
extern __at(0xFB1) __sfr T3CON;
typedef union {
  struct {
    unsigned TMR3ON:1;
    unsigned TMR3CS:1;
    unsigned nT3SYNC:1;
    unsigned T3CCP1:1;
    unsigned T3CKPS0:1;
    unsigned T3CKPS1:1;
    unsigned T3CCP2:1;
    unsigned T3RD16:1;
  };
} __T3CONbits_t;
extern __at(0xFB1) volatile __T3CONbits_t T3CONbits;
#define TMR3ON T3CONbits.TMR3ON
#define TMR3CS T3CONbits.TMR3CS
#define nT3SYNC T3CONbits.nT3SYNC
#define T3CCP1 T3CONbits.T3CCP1
#define T3CKPS0 T3CONbits.T3CKPS0
#define T3CKPS1 T3CONbits.T3CKPS1
#define T3CCP2 T3CONbits.T3CCP2
#define T3RD16 T3CONbits.T3RD16

extern __at(0xFB2) __sfr TMR3L;
extern __at(0xFB3) __sfr TMR3H;
extern __at(0xFB4) __sfr CMCON;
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
extern __at(0xFB4) volatile __CMCONbits_t CMCONbits;
#define CM0 CMCONbits.CM0
#define CM1 CMCONbits.CM1
#define CM2 CMCONbits.CM2
#define CIS CMCONbits.CIS
#define C1INV CMCONbits.C1INV
#define C2INV CMCONbits.C2INV
#define C1OUT CMCONbits.C1OUT
#define C2OUT CMCONbits.C2OUT

extern __at(0xFB5) __sfr CVRCON;
typedef union {
  struct {
    unsigned CVR0:1;
    unsigned CVR1:1;
    unsigned CVR2:1;
    unsigned CVR3:1;
    unsigned CVRSS:1;
    unsigned CVRR:1;
    unsigned CVROE:1;
    unsigned CVREN:1;
  };
} __CVRCONbits_t;
extern __at(0xFB5) volatile __CVRCONbits_t CVRCONbits;
#define CVR0 CVRCONbits.CVR0
#define CVR1 CVRCONbits.CVR1
#define CVR2 CVRCONbits.CVR2
#define CVR3 CVRCONbits.CVR3
#define CVRSS CVRCONbits.CVRSS
#define CVRR CVRCONbits.CVRR
#define CVROE CVRCONbits.CVROE
#define CVREN CVRCONbits.CVREN

extern __at(0xFB6) __sfr ECCP1AS;
typedef union {
  struct {
    unsigned PSSBD0:1;
    unsigned PSSBD1:1;
    unsigned PSSAC0:1;
    unsigned PSSAC1:1;
    unsigned ECCPAS0:1;
    unsigned ECCPAS1:1;
    unsigned ECCPAS2:1;
    unsigned ECCPASE:1;
  };
} __ECCP1ASbits_t;
extern __at(0xFB6) volatile __ECCP1ASbits_t ECCP1ASbits;
#define PSSBD0 ECCP1ASbits.PSSBD0
#define PSSBD1 ECCP1ASbits.PSSBD1
#define PSSAC0 ECCP1ASbits.PSSAC0
#define PSSAC1 ECCP1ASbits.PSSAC1
#define ECCPAS0 ECCP1ASbits.ECCPAS0
#define ECCPAS1 ECCP1ASbits.ECCPAS1
#define ECCPAS2 ECCP1ASbits.ECCPAS2
#define ECCPASE ECCP1ASbits.ECCPASE

extern __at(0xFB7) __sfr ECCP1DEL;
typedef union {
  struct {
    unsigned PDC0:1;
    unsigned PDC1:1;
    unsigned PDC2:1;
    unsigned PDC3:1;
    unsigned PDC4:1;
    unsigned PDC5:1;
    unsigned PDC6:1;
    unsigned PRSEN:1;
  };
} __ECCP1DELbits_t;
extern __at(0xFB7) volatile __ECCP1DELbits_t ECCP1DELbits;
#define PDC0 ECCP1DELbits.PDC0
#define PDC1 ECCP1DELbits.PDC1
#define PDC2 ECCP1DELbits.PDC2
#define PDC3 ECCP1DELbits.PDC3
#define PDC4 ECCP1DELbits.PDC4
#define PDC5 ECCP1DELbits.PDC5
#define PDC6 ECCP1DELbits.PDC6
#define PRSEN ECCP1DELbits.PRSEN

extern __at(0xFB8) __sfr BAUDCON;
typedef union {
  struct {
    unsigned ABDEN:1;
    unsigned WUE:1;
    unsigned :1;
    unsigned BRG16:1;
    unsigned TXCKP:1;
    unsigned RXDTP:1;
    unsigned RCIDL:1;
    unsigned ABDOVF:1;
  };
} __BAUDCONbits_t;
extern __at(0xFB8) volatile __BAUDCONbits_t BAUDCONbits;
#define ABDEN BAUDCONbits.ABDEN
#define WUE BAUDCONbits.WUE
#define BRG16 BAUDCONbits.BRG16
#define TXCKP BAUDCONbits.TXCKP
#define RXDTP BAUDCONbits.RXDTP
#define RCIDL BAUDCONbits.RCIDL
#define ABDOVF BAUDCONbits.ABDOVF

extern __at(0xFBA) __sfr CCP2CON;
typedef union {
  struct {
    unsigned CCP2M0:1;
    unsigned CCP2M1:1;
    unsigned CCP2M2:1;
    unsigned CCP2M3:1;
    unsigned DC2B0:1;
    unsigned DC2B1:1;
    unsigned :1;
    unsigned :1;
  };
} __CCP2CONbits_t;
extern __at(0xFBA) volatile __CCP2CONbits_t CCP2CONbits;
#define CCP2M0 CCP2CONbits.CCP2M0
#define CCP2M1 CCP2CONbits.CCP2M1
#define CCP2M2 CCP2CONbits.CCP2M2
#define CCP2M3 CCP2CONbits.CCP2M3
#define DC2B0 CCP2CONbits.DC2B0
#define DC2B1 CCP2CONbits.DC2B1

extern __at(0xFBB) __sfr CCPR2L;
extern __at(0xFBC) __sfr CCPR2H;
extern __at(0xFBD) __sfr CCP1CON;
typedef union {
  struct {
    unsigned CCP1M0:1;
    unsigned CCP1M1:1;
    unsigned CCP1M2:1;
    unsigned CCP1M3:1;
    unsigned DC1B0:1;
    unsigned DC1B1:1;
    unsigned P1M0:1;
    unsigned P1M1:1;
  };
} __CCP1CONbits_t;
extern __at(0xFBD) volatile __CCP1CONbits_t CCP1CONbits;
#define CCP1M0 CCP1CONbits.CCP1M0
#define CCP1M1 CCP1CONbits.CCP1M1
#define CCP1M2 CCP1CONbits.CCP1M2
#define CCP1M3 CCP1CONbits.CCP1M3
#define DC1B0 CCP1CONbits.DC1B0
#define DC1B1 CCP1CONbits.DC1B1
#define P1M0 CCP1CONbits.P1M0
#define P1M1 CCP1CONbits.P1M1

extern __at(0xFBE) __sfr CCPR1L;
extern __at(0xFBF) __sfr CCPR1H;
extern __at(0xFC0) __sfr ADCON2;
typedef union {
  struct {
    unsigned ADCS0:1;
    unsigned ADCS1:1;
    unsigned ADCS2:1;
    unsigned ACQT0:1;
    unsigned ACQT1:1;
    unsigned ACQT2:1;
    unsigned :1;
    unsigned ADFM:1;
  };
} __ADCON2bits_t;
extern __at(0xFC0) volatile __ADCON2bits_t ADCON2bits;
#define ADCS0 ADCON2bits.ADCS0
#define ADCS1 ADCON2bits.ADCS1
#define ADCS2 ADCON2bits.ADCS2
#define ACQT0 ADCON2bits.ACQT0
#define ACQT1 ADCON2bits.ACQT1
#define ACQT2 ADCON2bits.ACQT2
#define ADFM ADCON2bits.ADFM

extern __at(0xFC1) __sfr ADCON1;
typedef union {
  struct {
    unsigned PCFG0:1;
    unsigned PCFG1:1;
    unsigned PCFG2:1;
    unsigned PCFG3:1;
    unsigned VCFG0:1;
    unsigned VCFG1:1;
    unsigned :1;
    unsigned :1;
  };
} __ADCON1bits_t;
extern __at(0xFC1) volatile __ADCON1bits_t ADCON1bits;
#define PCFG0 ADCON1bits.PCFG0
#define PCFG1 ADCON1bits.PCFG1
#define PCFG2 ADCON1bits.PCFG2
#define PCFG3 ADCON1bits.PCFG3
#define VCFG0 ADCON1bits.VCFG0
#define VCFG1 ADCON1bits.VCFG1

extern __at(0xFC2) __sfr ADCON0;
typedef union {
  struct {
    unsigned ADON:1;
    unsigned GO_DONE:1;
    unsigned CHS0:1;
    unsigned CHS1:1;
    unsigned CHS2:1;
    unsigned CHS3:1;
    unsigned :1;
    unsigned :1;
  };
  struct {
    unsigned :1;
    unsigned GO:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
  };
} __ADCON0bits_t;
extern __at(0xFC2) volatile __ADCON0bits_t ADCON0bits;
#define ADON ADCON0bits.ADON
#define GO_DONE ADCON0bits.GO_DONE
#define CHS0 ADCON0bits.CHS0
#define CHS1 ADCON0bits.CHS1
#define CHS2 ADCON0bits.CHS2
#define CHS3 ADCON0bits.CHS3
#define GO ADCON0bits.GO

extern __at(0xFC3) __sfr ADRESL;
extern __at(0xFC4) __sfr ADRESH;
extern __at(0xFC5) __sfr SSPCON2;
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
extern __at(0xFC5) volatile __SSPCON2bits_t SSPCON2bits;
#define SEN SSPCON2bits.SEN
#define RSEN SSPCON2bits.RSEN
#define PEN SSPCON2bits.PEN
#define RCEN SSPCON2bits.RCEN
#define ACKEN SSPCON2bits.ACKEN
#define ACKDT SSPCON2bits.ACKDT
#define ACKSTAT SSPCON2bits.ACKSTAT
#define GCEN SSPCON2bits.GCEN

extern __at(0xFC6) __sfr SSPCON1;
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
} __SSPCON1bits_t;
extern __at(0xFC6) volatile __SSPCON1bits_t SSPCON1bits;
#define SSPM0 SSPCON1bits.SSPM0
#define SSPM1 SSPCON1bits.SSPM1
#define SSPM2 SSPCON1bits.SSPM2
#define SSPM3 SSPCON1bits.SSPM3
#define CKP SSPCON1bits.CKP
#define SSPEN SSPCON1bits.SSPEN
#define SSPOV SSPCON1bits.SSPOV
#define WCOL SSPCON1bits.WCOL

extern __at(0xFC7) __sfr SSPSTAT;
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
extern __at(0xFC7) volatile __SSPSTATbits_t SSPSTATbits;
#define R_nW SSPSTATbits.R_nW
#define D_nA SSPSTATbits.D_nA
#define CKE SSPSTATbits.CKE
#define SMP SSPSTATbits.SMP

extern __at(0xFC8) __sfr SSPADD;
extern __at(0xFC9) __sfr SSPBUF;
extern __at(0xFCA) __sfr T2CON;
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
extern __at(0xFCA) volatile __T2CONbits_t T2CONbits;
#define T2CKPS0 T2CONbits.T2CKPS0
#define T2CKPS1 T2CONbits.T2CKPS1
#define TMR2ON T2CONbits.TMR2ON
#define TOUTPS0 T2CONbits.TOUTPS0
#define TOUTPS1 T2CONbits.TOUTPS1
#define TOUTPS2 T2CONbits.TOUTPS2
#define TOUTPS3 T2CONbits.TOUTPS3

extern __at(0xFCB) __sfr PR2;
extern __at(0xFCC) __sfr TMR2;
extern __at(0xFCD) __sfr T1CON;
typedef union {
  struct {
    unsigned TMR1ON:1;
    unsigned TMR1CS:1;
    unsigned nT1SYNC:1;
    unsigned T1OSCEN:1;
    unsigned T1CKPS0:1;
    unsigned T1CKPS1:1;
    unsigned T1RUN:1;
    unsigned RD16:1;
  };
} __T1CONbits_t;
extern __at(0xFCD) volatile __T1CONbits_t T1CONbits;
#define TMR1ON T1CONbits.TMR1ON
#define TMR1CS T1CONbits.TMR1CS
#define nT1SYNC T1CONbits.nT1SYNC
#define T1OSCEN T1CONbits.T1OSCEN
#define T1CKPS0 T1CONbits.T1CKPS0
#define T1CKPS1 T1CONbits.T1CKPS1
#define T1RUN T1CONbits.T1RUN
#define RD16 T1CONbits.RD16

extern __at(0xFCE) __sfr TMR1L;
extern __at(0xFCF) __sfr TMR1H;
extern __at(0xFD0) __sfr RCON;
typedef union {
  struct {
    unsigned nBOR:1;
    unsigned nPOR:1;
    unsigned nPD:1;
    unsigned nTO:1;
    unsigned nRI:1;
    unsigned :1;
    unsigned SBOREN:1;
    unsigned IPEN:1;
  };
} __RCONbits_t;
extern __at(0xFD0) volatile __RCONbits_t RCONbits;
#define nBOR RCONbits.nBOR
#define nPOR RCONbits.nPOR
#define nPD RCONbits.nPD
#define nTO RCONbits.nTO
#define nRI RCONbits.nRI
#define SBOREN RCONbits.SBOREN
#define IPEN RCONbits.IPEN

extern __at(0xFD1) __sfr WDTCON;
typedef union {
  struct {
    unsigned SWDTEN:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
  };
} __WDTCONbits_t;
extern __at(0xFD1) volatile __WDTCONbits_t WDTCONbits;
#define SWDTEN WDTCONbits.SWDTEN

extern __at(0xFD2) __sfr HLVDCON;
typedef union {
  struct {
    unsigned HLVDL0:1;
    unsigned HLVDL1:1;
    unsigned HLVDL2:1;
    unsigned HLVDL3:1;
    unsigned HLVDEN:1;
    unsigned IRVST:1;
    unsigned :1;
    unsigned VDIRMAG:1;
  };
} __HLVDCONbits_t;
extern __at(0xFD2) volatile __HLVDCONbits_t HLVDCONbits;
#define HLVDL0 HLVDCONbits.HLVDL0
#define HLVDL1 HLVDCONbits.HLVDL1
#define HLVDL2 HLVDCONbits.HLVDL2
#define HLVDL3 HLVDCONbits.HLVDL3
#define HLVDEN HLVDCONbits.HLVDEN
#define IRVST HLVDCONbits.IRVST
#define VDIRMAG HLVDCONbits.VDIRMAG

extern __at(0xFD3) __sfr OSCCON;
typedef union {
  struct {
    unsigned SCS0:1;
    unsigned SCS1:1;
    unsigned IOFS:1;
    unsigned OSTS:1;
    unsigned IRCF0:1;
    unsigned IRCF1:1;
    unsigned IRCF2:1;
    unsigned IDLEN:1;
  };
} __OSCCONbits_t;
extern __at(0xFD3) volatile __OSCCONbits_t OSCCONbits;
#define SCS0 OSCCONbits.SCS0
#define SCS1 OSCCONbits.SCS1
#define IOFS OSCCONbits.IOFS
#define OSTS OSCCONbits.OSTS
#define IRCF0 OSCCONbits.IRCF0
#define IRCF1 OSCCONbits.IRCF1
#define IRCF2 OSCCONbits.IRCF2
#define IDLEN OSCCONbits.IDLEN

extern __at(0xFD5) __sfr T0CON;
typedef union {
  struct {
    unsigned T0PS0:1;
    unsigned T0PS1:1;
    unsigned T0PS2:1;
    unsigned PSA:1;
    unsigned T0SE:1;
    unsigned T0CS:1;
    unsigned T08BIT:1;
    unsigned TMR0ON:1;
  };
} __T0CONbits_t;
extern __at(0xFD5) volatile __T0CONbits_t T0CONbits;
#define T0PS0 T0CONbits.T0PS0
#define T0PS1 T0CONbits.T0PS1
#define T0PS2 T0CONbits.T0PS2
#define PSA T0CONbits.PSA
#define T0SE T0CONbits.T0SE
#define T0CS T0CONbits.T0CS
#define T08BIT T0CONbits.T08BIT
#define TMR0ON T0CONbits.TMR0ON

extern __at(0xFD6) __sfr TMR0L;
extern __at(0xFD7) __sfr TMR0H;
extern __at(0xFD8) __sfr STATUS;
typedef union {
  struct {
    unsigned C:1;
    unsigned DC:1;
    unsigned Z:1;
    unsigned OV:1;
    unsigned N:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
  };
} __STATUSbits_t;
extern __at(0xFD8) volatile __STATUSbits_t STATUSbits;

extern __at(0xFD9) __sfr FSR2L;
extern __at(0xFDA) __sfr FSR2H;
extern __at(0xFDB) __sfr PLUSW2;
extern __at(0xFDC) __sfr PREINC2;
extern __at(0xFDD) __sfr POSTDEC2;
extern __at(0xFDE) __sfr POSTINC2;
extern __at(0xFDF) __sfr INDF2;
extern __at(0xFE0) __sfr BSR;
extern __at(0xFE1) __sfr FSR1L;
extern __at(0xFE2) __sfr FSR1H;
extern __at(0xFE3) __sfr PLUSW1;
extern __at(0xFE4) __sfr PREINC1;
extern __at(0xFE5) __sfr POSTDEC1;
extern __at(0xFE6) __sfr POSTINC1;
extern __at(0xFE7) __sfr INDF1;
extern __at(0xFE8) __sfr WREG;
extern __at(0xFE9) __sfr FSR0L;
extern __at(0xFEA) __sfr FSR0H;
extern __at(0xFEB) __sfr PLUSW0;
extern __at(0xFEC) __sfr PREINC0;
extern __at(0xFED) __sfr POSTDEC0;
extern __at(0xFEE) __sfr POSTINC0;
extern __at(0xFEF) __sfr INDF0;
extern __at(0xFF0) __sfr INTCON3;
typedef union {
  struct {
    unsigned INT1IF:1;
    unsigned INT2IF:1;
    unsigned :1;
    unsigned INT1IE:1;
    unsigned INT2IE:1;
    unsigned :1;
    unsigned INT1IP:1;
    unsigned INT2IP:1;
  };
} __INTCON3bits_t;
extern __at(0xFF0) volatile __INTCON3bits_t INTCON3bits;
#define INT1IF INTCON3bits.INT1IF
#define INT2IF INTCON3bits.INT2IF
#define INT1IE INTCON3bits.INT1IE
#define INT2IE INTCON3bits.INT2IE
#define INT1IP INTCON3bits.INT1IP
#define INT2IP INTCON3bits.INT2IP

extern __at(0xFF1) __sfr INTCON2;
typedef union {
  struct {
    unsigned RBIP:1;
    unsigned :1;
    unsigned TMR0IP:1;
    unsigned :1;
    unsigned INTEDG2:1;
    unsigned INTEDG1:1;
    unsigned INTEDG0:1;
    unsigned nRBPU:1;
  };
} __INTCON2bits_t;
extern __at(0xFF1) volatile __INTCON2bits_t INTCON2bits;
#define RBIP INTCON2bits.RBIP
#define TMR0IP INTCON2bits.TMR0IP
#define INTEDG2 INTCON2bits.INTEDG2
#define INTEDG1 INTCON2bits.INTEDG1
#define INTEDG0 INTCON2bits.INTEDG0
#define nRBPU INTCON2bits.nRBPU

extern __at(0xFF2) __sfr INTCON;
typedef union {
  struct {
    unsigned RBIF:1;
    unsigned INT0IF:1;
    unsigned TMR0IF:1;
    unsigned RBIE:1;
    unsigned INT0IE:1;
    unsigned TMR0IE:1;
    unsigned PEIE:1;
    unsigned GIE:1;
  };
  struct {
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned GIEL:1;
    unsigned GIEH:1;
  };
} __INTCONbits_t;
extern __at(0xFF2) volatile __INTCONbits_t INTCONbits;
#define RBIF INTCONbits.RBIF
#define INT0IF INTCONbits.INT0IF
#define TMR0IF INTCONbits.TMR0IF
#define RBIE INTCONbits.RBIE
#define INT0IE INTCONbits.INT0IE
#define TMR0IE INTCONbits.TMR0IE
#define PEIE INTCONbits.PEIE
#define GIE INTCONbits.GIE
#define GIEL INTCONbits.GIEL
#define GIEH INTCONbits.GIEH

extern __at(0xFF3) __sfr PRODL;
extern __at(0xFF4) __sfr PRODH;
extern __at(0xFF5) __sfr TABLAT;
extern __at(0xFF6) __sfr TBLPTRL;
extern __at(0xFF7) __sfr TBLPTRH;
extern __at(0xFF8) __sfr TBLPTRU;
extern __at(0xFF9) __sfr PCL;
extern __at(0xFFA) __sfr PCLATH;
extern __at(0xFFB) __sfr PCLATU;
extern __at(0xFFC) __sfr STKPTR;
typedef union {
  struct {
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
    unsigned STKUNF:1;
    unsigned STKFUL:1;
  };
} __STKPTRbits_t;
extern __at(0xFFC) volatile __STKPTRbits_t STKPTRbits;
#define STKUNF STKPTRbits.STKUNF
#define STKFUL STKPTRbits.STKFUL

extern __at(0xFFD) __sfr TOSL;
extern __at(0xFFE) __sfr TOSH;
extern __at(0xFFF) __sfr TOSU;
/* Enki's debugger: code made from a flowchart in debug mode reports each block to these unimplemented registers,
 * which a real chip ignores. */
extern __at(0xF85) __sfr ENKI_BLOCK_LOW;
extern __at(0xF86) __sfr ENKI_BLOCK_HIGH;
extern __at(0xF87) __sfr ENKI_REPORT;

/* What the chip has beyond Timer0 and its ports, for Enki's library (enki.h). */
#define ENKI_HAS_TIMER1
#define ENKI_HAS_CCP
#define ENKI_HAS_ADC
#define ENKI_HAS_MSSP
#define ENKI_HAS_USART

/*
 * The configuration bytes, at program addresses 0x300000–0x30000D, set with #pragma config as in XC8:
 *   #pragma config FOSC = XT_XT, WDT = OFF, LVP = OFF, PBADEN = OFF, XINST = OFF
 * is a 4 MHz crystal, no watchdog timer, no low-voltage programming, PORTB digital at reset, and the standard
 * instruction set, which SDCC needs. A setting left out stays as on an unprogrammed chip: an external clock
 * (EC), the watchdog timer on, PORTB analog.
 */

#endif
