/* Enki's library: enki_hundredths(), for lcd_print_decimal() and serial_print_decimal(). */
#include "enki_private.h"

unsigned long enki_hundredths(float number) {
  /* SDCC's float routines each take RAM of their own, and its multiply takes 70 bytes with the routines it calls, so
   * this doubles and adds instead: 100 = 3 × 32 + 4. */
  float times4 = number + number;
  float times32;
  times4 += times4;
  times32 = times4 + times4;
  times32 += times32;
  times32 += times32;
  return times32 + times32 + times32 + times4 + 0.5;
}
