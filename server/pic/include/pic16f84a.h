/*
 * PIC16F84A registers for SDCC, from the PIC16F84A datasheet (DS35007). Each register is a variable at its data
 * address, and its bits are fields of NAMEbits: PORTBbits.RB0, INTCONbits.GIE. Most bits also have a name of their
 * own (RB0, TRISB0, GIE), as in Microchip's XC8 compiler, so code from XC8 tutorials reads the same.
 * Written by scripts/pic-registers.ts; edit that, not this file.
 */
#ifndef ENKI_PIC16F84A_H
#define ENKI_PIC16F84A_H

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
    unsigned :1;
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

extern __at(0x008) __sfr EEDATA;
extern __at(0x009) __sfr EEADR;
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
    unsigned EEIE:1;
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
#define EEIE INTCONbits.EEIE
#define GIE INTCONbits.GIE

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
    unsigned :1;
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

extern __at(0x088) __sfr EECON1;
typedef union {
  struct {
    unsigned RD:1;
    unsigned WR:1;
    unsigned WREN:1;
    unsigned WRERR:1;
    unsigned EEIF:1;
    unsigned :1;
    unsigned :1;
    unsigned :1;
  };
} __EECON1bits_t;
extern __at(0x088) volatile __EECON1bits_t EECON1bits;
#define WREN EECON1bits.WREN
#define WRERR EECON1bits.WRERR
#define EEIF EECON1bits.EEIF

extern __at(0x089) __sfr EECON2;
/* Enki's debugger: code made from a flowchart in debug mode reports each block to these unimplemented registers,
 * which a real chip ignores. */
extern __at(0x050) __sfr ENKI_BLOCK_LOW;
extern __at(0x051) __sfr ENKI_BLOCK_HIGH;
extern __at(0x052) __sfr ENKI_REPORT;

/* What the chip has beyond Timer0 and its ports, for Enki's library (enki.h). */
/* Nothing more. */

/*
 * The configuration word, at program address 0x2007. Combine settings with &:
 *   __code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF & _PWRTE_ON;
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
#define _CP_ON 0xF
#define _CP_OFF 0x3FFF

#endif
