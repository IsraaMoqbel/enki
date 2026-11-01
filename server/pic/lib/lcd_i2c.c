/* Enki's library: a 16×2 LCD on an I2C backpack. */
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

/* The high four bits of value on D4–D7 and bit 0 on RS, latched by a pulse on E. */
void enki_lcd_i2c_nibble(unsigned char address, unsigned char value) {
  expander(address, value | ENABLE);
  expander(address, value & ~ENABLE);
}

void lcd_init(unsigned char address) {
#ifdef __SDCC_pic16
  SSPCON1 = 0x28;  // I2C master
#else
  SSPCON = 0x28;  // I2C master
#endif
  SSPADD = 9;     // 100 kHz
  SSPSTAT = 0;
  enki_lcd_start(address);
}

#endif
