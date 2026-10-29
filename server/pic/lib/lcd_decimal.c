/* Enki's library: lcd_print_decimal(). */
#include "enki_private.h"

#ifdef ENKI_HAS_MSSP

void lcd_print_decimal(unsigned char address, float number) {
  long whole;
  unsigned char hundredths;
  if (number < 0) {
    enki_lcd_send(address, '-', LCD_DATA);
    number = -number;
  }
  number += 0.005;  // rounds to two decimals, as Arduino's print does
  whole = number;
  hundredths = (number - whole) * 100;
  lcd_print_number(address, whole);
  enki_lcd_send(address, '.', LCD_DATA);
  enki_lcd_send(address, '0' + hundredths / 10, LCD_DATA);
  enki_lcd_send(address, '0' + hundredths % 10, LCD_DATA);
}

#endif
