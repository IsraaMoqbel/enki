/*
 * Enki's library: the data EEPROM, which keeps its bytes without power (section 3.0 of the PIC16F87XA and PIC16F84A
 * datasheets, 7.0 of the PIC18F4550's). Each waits for a write under way to end first: reading during one doesn't
 * work, and a second write wouldn't start.
 */
#include "enki_private.h"

/*
 * Waits for a write under way, then points EEADR at `address` in the data EEPROM, rather than program memory or, on a
 * PIC18, the configuration bytes. A macro, as SDCC moves EEDATA's write in eeprom_write before a call to a function.
 */
#if defined(__SDCC_PIC16F84A)
#define SELECT(address)             \
  while (EECON1bits.WR) continue; \
  EEADR = (address)
#elif defined(__SDCC_pic16)
#define SELECT(address)             \
  while (EECON1bits.WR) continue; \
  EEADR = (address);                \
  EEPGD = 0;                        \
  CFGS = 0
#else
#define SELECT(address)             \
  while (EECON1bits.WR) continue; \
  EEADR = (address);                \
  EEPGD = 0
#endif

unsigned char eeprom_read(unsigned char address) {
  SELECT(address);
  EECON1bits.RD = 1;
  return EEDATA;
}

/*
 * Starts writing, which takes the chip 4 ms (8 on the PIC16F877A, as in MPLAB X) while the program goes on. The write
 * starts only if 55h and AAh are written to EECON2 just before WR is set, which SDCC compiles to the five instructions
 * of the datasheet's example, so an interrupt mustn't come between them.
 */
void eeprom_write(unsigned char address, unsigned char value) {
  bool interrupts;
  SELECT(address);
  EEDATA = value;
  WREN = 1;
  interrupts = GIE;
  GIE = 0;
  EECON2 = 0x55;
  EECON2 = 0xAA;
  EECON1bits.WR = 1;
  if (interrupts) GIE = 1;
  WREN = 0;
}
