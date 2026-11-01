/*
 * Enki's library: a 16×2 LCD wired to 6 pins, RS, E and D4–D7, with RW to GND, as Arduino's LiquidCrystal drives one.
 * Writing a pin takes longer than the 37 µs the LCD needs for most instructions, so it doesn't wait between them.
 */
#include "enki_private.h"

/*
 * Each pin's latch address and bit, in variables of their own, as indexing an array takes SDCC's PIC14 port over a
 * hundred more instructions. They're written here rather than with enki_pin_write, which works both out on every write
 * and links the rest of pins.c with it.
 */
static unsigned char rs_latch, rs_mask, e_latch, e_mask;
static unsigned char d4_latch, d4_mask, d5_latch, d5_mask, d6_latch, d6_mask, d7_latch, d7_mask;

/* With the interrupt routine waiting, as in enki_pin_write. */
static void set(unsigned char latch, unsigned char mask, unsigned char high) {
  bool interrupts = GIE;
  GIE = 0;
  if (high) PORT(latch) |= mask;
  else PORT(latch) &= ~mask;
  GIE = interrupts;
}

/* Makes pin an output at LOW, and gives its bit. */
static unsigned char output(unsigned char pin) {
  unsigned char mask = 1 << (pin & 7);
  set(LAT_ADDRESS(pin), mask, 0);
  PORT(TRIS_ADDRESS(pin)) &= ~mask;
  return mask;
}

void lcd_init_pins(unsigned char rs, unsigned char e, unsigned char d4, unsigned char d5, unsigned char d6,
                   unsigned char d7) {
  rs_latch = LAT_ADDRESS(rs);
  rs_mask = output(rs);
  e_latch = LAT_ADDRESS(e);
  e_mask = output(e);
  d4_latch = LAT_ADDRESS(d4);
  d4_mask = output(d4);
  d5_latch = LAT_ADDRESS(d5);
  d5_mask = output(d5);
  d6_latch = LAT_ADDRESS(d6);
  d6_mask = output(d6);
  d7_latch = LAT_ADDRESS(d7);
  d7_mask = output(d7);
  enki_lcd_start(LCD_PINS);
}

/* The high four bits of value on D4–D7 and bit 0 on RS, latched as E falls. */
void enki_lcd_pins_nibble(unsigned char value) {
  set(rs_latch, rs_mask, value & LCD_DATA);
  set(d4_latch, d4_mask, value & 0x10);
  set(d5_latch, d5_mask, value & 0x20);
  set(d6_latch, d6_mask, value & 0x40);
  set(d7_latch, d7_mask, value & 0x80);
  set(e_latch, e_mask, 1);
  set(e_latch, e_mask, 0);
}
