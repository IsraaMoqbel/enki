/* Enki's library: random(), a linear congruential generator. */
#include "enki_private.h"

static unsigned long state = 1;

long random(long low, long high) {
  if (high <= low) return low;
  state = state * 1103515245UL + 12345;
  return low + (long)((state >> 8) % (unsigned long)(high - low));
}
