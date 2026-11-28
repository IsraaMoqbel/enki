/* Enki's library: serial_print_decimal(). */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

void serial_print_decimal(float number) {
  unsigned long hundredths;
  unsigned char tens = '0';
  if (ENKI_BELOW_ZERO(number)) {
    serial_write('-');
    number = -number;
  }
  hundredths = enki_hundredths(number);
  serial_print_number(hundredths / 100);
  /* The last two digits by subtracting, as dividing a byte calls two more of SDCC's routines. */
  hundredths %= 100;
  for (; hundredths >= 10; hundredths -= 10) tens++;
  serial_write('.');
  serial_write(tens);
  serial_write('0' + hundredths);
}

#endif
