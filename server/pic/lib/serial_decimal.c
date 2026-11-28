/* Enki's library: serial_print_decimal(). */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

void serial_print_decimal(float number) {
  if (ENKI_BELOW_ZERO(number)) {
    serial_write('-');
    number = -number;
  }
  enki_serial_digits(enki_hundredths(number), 2);
}

#endif
