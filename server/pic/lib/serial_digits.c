/* Enki's library: enki_serial_digits(), for serial_print_number() and serial_print_decimal(). */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

/* 10 to the power of `place`, 0 to 9. */
static unsigned long ten_to(unsigned char place) {
  switch (place) {
    case 9:
      return 1000000000;
    case 8:
      return 100000000;
    case 7:
      return 10000000;
    case 6:
      return 1000000;
    case 5:
      return 100000;
    case 4:
      return 10000;
    case 3:
      return 1000;
    case 2:
      return 100;
    case 1:
      return 10;
    default:
      return 1;
  }
}

/*
 * Each digit is how many times its place's power of ten can be taken away, as SDCC's long divide and remainder each
 * take RAM of their own (25 bytes the two), and dividing for each digit is slower anyway.
 */
void enki_serial_digits(unsigned long value, unsigned char decimals) {
  unsigned char place = 10, digit;
  unsigned long power;
  bool shown = false;
  while (place--) {
    power = ten_to(place);
    for (digit = '0'; value >= power; value -= power) digit++;
    /* No leading zeros, but always the digit before the point. */
    if (digit != '0' || place <= decimals) shown = true;
    if (!shown) continue;
    if (decimals && place + 1 == decimals) serial_write('.');
    serial_write(digit);
  }
}

#endif
