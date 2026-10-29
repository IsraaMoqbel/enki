/* Enki's library: show_digit(), for seven-segment displays. */
#include "enki_private.h"

void show_digit(const unsigned char *pins, int digit, bool common_anode) {
  static __code const unsigned char DIGITS[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F};
  unsigned char segments = digit >= 0 && digit <= 9 ? DIGITS[digit] : 0;
  unsigned char index;
  for (index = 0; index < 8; index++) {
    enki_pin_output(pins[index]);
    enki_pin_write(pins[index], ((segments >> index) & 1) != common_anode);
  }
}
