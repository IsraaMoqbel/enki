/* Enki's library: lcd_print_number(). */
#include "enki_private.h"

#ifdef ENKI_HAS_MSSP

void lcd_print_number(unsigned char address, long number) {
  char digits[10];
  unsigned char count = 0;
  unsigned long value = number;
  if (number < 0) {
    enki_lcd_send(address, '-', LCD_DATA);
    value = -number;
  }
  do {
    digits[count++] = '0' + value % 10;
    value /= 10;
  } while (value);
  while (count) enki_lcd_send(address, digits[--count], LCD_DATA);
}

#endif
