/*
 * Busy-wait delays for PIC programs compiled by Enki's compile server, which sets _XTAL_FREQ to the board's crystal.
 * __delay_ms and __delay_us are the names Microchip's XC8 compiler uses.
 */
#ifndef ENKI_DELAY_H
#define ENKI_DELAY_H

/* Waits `ms` milliseconds. */
void delay_ms(unsigned int ms);
/* Waits about `us` microseconds, to within a few instruction cycles; at least the time a call takes. */
void delay_us(unsigned int us);

#define __delay_ms(ms) delay_ms(ms)
#define __delay_us(us) delay_us(us)

#endif
