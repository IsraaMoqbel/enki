/* Enki's library: analog_read(). */
#include <delay.h>
#include "enki_private.h"

#ifdef ENKI_HAS_ADC

unsigned int analog_read(unsigned char channel) {
#ifdef __SDCC_pic16
  ADCON2 = 0x81;                   // right justified, FOSC/8, acquisition timed by the wait below
  ADCON0 = (channel << 2) | 0x01;  // the channel, A/D on
#else
  ADCON0 = 0x41 | (channel << 3);  // FOSC/8, the channel, A/D on
#endif
  delay_us(20);                    // for the holding capacitor to charge
  GO_DONE = 1;
  while (GO_DONE);
  return ((unsigned int)ADRESH << 8) | ADRESL;
}

#endif
