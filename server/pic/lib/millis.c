/* Enki's library: millis(). */
#include "enki_private.h"

#ifdef ENKI_HAS_TIMER1

unsigned long millis(void) {
  return micros() / 1000;
}

#endif
