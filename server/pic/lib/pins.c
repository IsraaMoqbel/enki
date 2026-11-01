/* Enki's library: pins as numbers (port × 8 + bit), through the port, latch and TRIS registers' addresses. */
#include "enki_private.h"

#define TRIS(pin) PORT(TRIS_ADDRESS(pin))

unsigned char enki_mask(unsigned char pin) {
  return 1 << (pin & 7);
}

void enki_pin_output(unsigned char pin) {
  TRIS(pin) &= ~enki_mask(pin);
}

void enki_pin_input(unsigned char pin) {
  TRIS(pin) |= enki_mask(pin);
}

/*
 * SDCC reads the latch, changes the bit and writes the latch back in separate instructions. The interrupt routine
 * changing a tone's or servo's pin on the same port in between would have its change undone, so it waits.
 */
void enki_pin_write(unsigned char pin, bool high) {
  unsigned char mask = enki_mask(pin);
  bool interrupts = GIE;
  GIE = 0;
  if (high) PORT(LAT_ADDRESS(pin)) |= mask;
  else PORT(LAT_ADDRESS(pin)) &= ~mask;
  GIE = interrupts;
}

bool enki_pin_read(unsigned char pin) {
  return (PORT(PORT_ADDRESS(pin)) & enki_mask(pin)) != 0;
}
