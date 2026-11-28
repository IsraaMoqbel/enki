/* Enki's library: serial_print_number(). */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

void serial_print_number(long number) {
  unsigned long value = number;
  if (number < 0) {
    serial_write('-');
    value = -number;
  }
  enki_serial_digits(value, 0);
}

#endif
