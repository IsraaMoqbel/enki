/* Enki's library: serial_print_number(). */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

void serial_print_number(long number) {
  char digits[10];
  unsigned char count = 0;
  unsigned long value = number;
  if (number < 0) {
    serial_write('-');
    value = -number;
  }
  do {
    digits[count++] = '0' + value % 10;
    value /= 10;
  } while (value);
  while (count) serial_write(digits[--count]);
}

#endif
