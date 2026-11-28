/* Enki's library: serial_line_number(), the whole number a line typed in the serial monitor starts with. */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

long serial_line_number(void) {
  unsigned char i = 0;
  bool negative;
  long number = 0, twice;
  while (serial_line[i] == ' ' || serial_line[i] == '\t') i++;
  negative = serial_line[i] == '-';
  if (negative || serial_line[i] == '+') i++;
  for (; serial_line[i] >= '0' && serial_line[i] <= '9'; i++) {
    /* Times 10 as 8 + 2 times, by shifting and adding, as SDCC's long multiply takes 26 bytes of RAM of its own. */
    number <<= 1;
    twice = number;
    number <<= 2;
    number += twice;
    number += serial_line[i] - '0';
  }
  return negative ? -number : number;
}

#endif
