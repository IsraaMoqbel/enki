/* Enki's library: serial_line_decimal(), the decimal a line typed in the serial monitor starts with. */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

/* What a digit after the point is worth: a tenth, a hundredth and so on, to the sixth place, as far as a float holds. */
static float place(unsigned char places) {
  switch (places) {
    case 1:
      return 0.1;
    case 2:
      return 0.01;
    case 3:
      return 0.001;
    case 4:
      return 0.0001;
    case 5:
      return 0.00001;
    default:
      return 0.000001;
  }
}

/*
 * SDCC's float multiply and divide each take over 60 bytes of RAM of their own, and turning a long into a float more,
 * so this only adds, which printing decimals needs anyway: times 10 as 8 + 2 times, and each digit as that many ones,
 * or tenths, hundredths and so on after the point. A float holds whole numbers exactly to 16777216.
 */
float serial_line_decimal(void) {
  unsigned char i = 0, places = 0, digit;
  bool negative;
  float number = 0, worth;
  while (serial_line[i] == ' ' || serial_line[i] == '\t') i++;
  negative = serial_line[i] == '-';
  if (negative || serial_line[i] == '+') i++;
  for (; serial_line[i] >= '0' && serial_line[i] <= '9'; i++) {
    worth = number + number;
    number = worth + worth;
    number += number;
    number += worth;
    for (digit = serial_line[i] - '0'; digit; digit--) number += 1.0;
  }
  if (serial_line[i] == '.') {
    for (i++; serial_line[i] >= '0' && serial_line[i] <= '9' && places < 6; i++) {
      worth = place(++places);
      for (digit = serial_line[i] - '0'; digit; digit--) number += worth;
    }
  }
  return negative ? -number : number;
}

#endif
