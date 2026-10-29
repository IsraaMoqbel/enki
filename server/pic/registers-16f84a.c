/* Defines each register once for the linker. Written by scripts/pic-registers.ts; edit that, not this file. */
#include <pic16f84a.h>

__at(0x000) __sfr INDF;
__at(0x001) __sfr TMR0;
__at(0x002) __sfr PCL;
__at(0x003) __sfr STATUS;
__at(0x003) volatile __STATUSbits_t STATUSbits;
__at(0x004) __sfr FSR;
__at(0x005) __sfr PORTA;
__at(0x005) volatile __PORTAbits_t PORTAbits;
__at(0x006) __sfr PORTB;
__at(0x006) volatile __PORTBbits_t PORTBbits;
__at(0x008) __sfr EEDATA;
__at(0x009) __sfr EEADR;
__at(0x00A) __sfr PCLATH;
__at(0x00B) __sfr INTCON;
__at(0x00B) volatile __INTCONbits_t INTCONbits;
__at(0x081) __sfr OPTION_REG;
__at(0x081) volatile __OPTION_REGbits_t OPTION_REGbits;
__at(0x085) __sfr TRISA;
__at(0x085) volatile __TRISAbits_t TRISAbits;
__at(0x086) __sfr TRISB;
__at(0x086) volatile __TRISBbits_t TRISBbits;
__at(0x088) __sfr EECON1;
__at(0x088) volatile __EECON1bits_t EECON1bits;
__at(0x089) __sfr EECON2;
__at(0x050) __sfr ENKI_BLOCK_LOW;
__at(0x051) __sfr ENKI_BLOCK_HIGH;
__at(0x052) __sfr ENKI_REPORT;
