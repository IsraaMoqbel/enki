/* Enki's library: lcd_print_decimal(). */
#include "enki_private.h"

void lcd_print_decimal(unsigned char address, float number) {
  unsigned long hundredths;
  unsigned char tens = '0';
  if (ENKI_BELOW_ZERO(number)) {
    enki_lcd_send(address, '-', LCD_DATA);
    number = -number;
  }
  hundredths = enki_hundredths(number);
  lcd_print_number(address, hundredths / 100);
  /* The last two digits by subtracting, as dividing a byte calls two more of SDCC's routines. */
  hundredths %= 100;
  for (; hundredths >= 10; hundredths -= 10) tens++;
  enki_lcd_send(address, '.', LCD_DATA);
  enki_lcd_send(address, tens, LCD_DATA);
  enki_lcd_send(address, '0' + hundredths, LCD_DATA);
}
