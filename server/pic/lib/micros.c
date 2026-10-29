/* Enki's library: micros(), from Timer1 and its overflows. */
#include "enki_private.h"

#ifdef ENKI_HAS_TIMER1

unsigned int enki_timer1(void) {
  unsigned char low, high;
  do {
    high = TMR1H;
    low = TMR1L;
  } while (high != TMR1H);
  return ((unsigned int)high << 8) | low;
}

unsigned long micros(void) {
  unsigned int high;
  unsigned char low, upper;
  GIE = 0;
  // TMR1L can roll over between reading it and TMR1H; read TMR1H on both sides to catch that.
  do {
    upper = TMR1H;
    low = TMR1L;
  } while (upper != TMR1H);
  high = enki_timer1_overflows;
  // An overflow not yet counted.
  if (TMR1IF && !(upper & 0x80)) high++;
  GIE = 1;
  return ((unsigned long)high << 16) | ((unsigned int)upper << 8) | low;
}

#endif
