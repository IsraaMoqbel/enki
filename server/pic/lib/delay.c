/* Enki's library: delay(), timed by micros() so interrupts don't make it longer. */
#include "enki_private.h"

void delay(unsigned long ms) {
  unsigned long start = micros();
  unsigned long length = ms * 1000;
  while (micros() - start < length);
}
