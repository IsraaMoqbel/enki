/* Enki's library: a 16×2 LCD on an I2C backpack. */
#include <delay.h>
#include "enki_private.h"

#ifdef ENKI_HAS_MSSP

/* I2C through the MSSP module, to a PCF8574 whose outputs drive the LCD as LiquidCrystal_I2C does. */

#define BACKLIGHT 0x08
#define ENABLE 0x04

static void i2c_wait(void) {
  while ((SSPCON2 & 0x1F) || R_nW);
}

/* Sets the backpack's 8 outputs: one I2C transfer. */
static void expander(unsigned char address, unsigned char value) {
  i2c_wait();
  SEN = 1;
  i2c_wait();
  SSPBUF = address << 1;
  i2c_wait();
  SSPBUF = value | BACKLIGHT;
  i2c_wait();
  PEN = 1;
}

/* Sends the high four bits of value to D4–D7, latched by a pulse on E. */
static void nibble(unsigned char address, unsigned char value) {
  expander(address, value | ENABLE);
  expander(address, value & ~ENABLE);
}

void enki_lcd_send(unsigned char address, unsigned char value, unsigned char mode) {
  nibble(address, (value & 0xF0) | mode);
  nibble(address, (value << 4) | mode);
}

void lcd_init(unsigned char address) {
#ifdef __SDCC_pic16
  SSPCON1 = 0x28;  // I2C master
#else
  SSPCON = 0x28;  // I2C master
#endif
  SSPADD = 9;     // 100 kHz
  SSPSTAT = 0;
  delay_ms(50);
  nibble(address, 0x30);
  delay_ms(5);
  nibble(address, 0x30);
  delay_us(150);
  nibble(address, 0x30);
  nibble(address, 0x20);        // 4-bit mode
  enki_lcd_send(address, 0x28, 0);   // two lines
  enki_lcd_send(address, 0x0C, 0);   // display on, no cursor
  lcd_clear(address);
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

#endif
