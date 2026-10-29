/* Enki's library: millis(). */
#include "enki_private.h"

unsigned long millis(void) {
  return micros() / 1000;
}
