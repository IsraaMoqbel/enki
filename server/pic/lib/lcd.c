/*
 * Enki's library: a 16×2 LCD, on an I2C backpack (lcd_i2c.c) or wired to pins (lcd_pins.c), in 4-bit mode.
 *
 * A PIC16 keeps 8 return addresses, and the interrupt routine can take one at any time. Flowcharts call these from
 * setup() and loop(), a call down from main(), so a function here may go at most 5 calls deeper, as lcd_init does
 * through enki_lcd_start, nibble, enki_lcd_i2c_nibble, expander and i2c_wait. One more and the chip returns to the
 * wrong place.
 */
#include <delay.h>
#include "enki_private.h"

/* Sends the high four bits of value to D4–D7, with bit 0 (LCD_DATA) as RS. */
static void nibble(unsigned char address, unsigned char value) {
#ifdef ENKI_HAS_MSSP
  if (address != LCD_PINS) {
    enki_lcd_i2c_nibble(address, value);
    return;
  }
#endif
  enki_lcd_pins_nibble(value);
}

void enki_lcd_send(unsigned char address, unsigned char value, unsigned char mode) {
  unsigned char high = (value & 0xF0) | mode;
  unsigned char low = (value << 4) | mode;
  // Not through nibble(), which would be a call deeper.
#ifdef ENKI_HAS_MSSP
  if (address != LCD_PINS) {
    enki_lcd_i2c_nibble(address, high);
    enki_lcd_i2c_nibble(address, low);
    return;
  }
#endif
  enki_lcd_pins_nibble(high);
  enki_lcd_pins_nibble(low);
}

/* Starts the LCD in 4-bit mode as the HD44780's datasheet does (figure 24), then sets it up as LiquidCrystal does. */
void enki_lcd_start(unsigned char address) {
  delay_ms(50);
  nibble(address, 0x30);
  delay_ms(5);
  nibble(address, 0x30);
  delay_us(150);
  nibble(address, 0x30);
  nibble(address, 0x20);        // 4-bit mode
  enki_lcd_send(address, 0x28, 0);   // two lines
  enki_lcd_send(address, 0x0C, 0);   // display on, no cursor
  enki_lcd_send(address, 0x01, 0);   // clear
  delay_ms(2);
  enki_lcd_send(address, 0x06, 0);   // left to right
}

void lcd_clear(unsigned char address) {
  enki_lcd_send(address, 0x01, 0);
  delay_ms(2);
}

void lcd_set_cursor(unsigned char address, unsigned char column, unsigned char row) {
  enki_lcd_send(address, 0x80 | (row ? 0x40 : 0) | column, 0);
}

void lcd_print_text(unsigned char address, const char *text) {
  while (*text) enki_lcd_send(address, *text++, LCD_DATA);
}
