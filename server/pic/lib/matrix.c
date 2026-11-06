/* Enki's library: an 8×8 LED matrix on a MAX7219, sent its registers a bit at a time on any three pins. */
#include "enki_private.h"

/* Each call goes at most two deeper (matrix_send, then enki_pin_write), well within the PIC16's return stack. */
void matrix_send(const unsigned char *pins, unsigned char address, unsigned char value) {
  unsigned char bit;
  /* The address goes first, then the value, top bit first. */
  unsigned char byte = address;
  enki_pin_write(pins[2], false);
  for (bit = 0; bit < 16; bit++) {
    if (bit == 8) byte = value;
    enki_pin_write(pins[0], (byte & 0x80) != 0);
    enki_pin_write(pins[1], true);
    enki_pin_write(pins[1], false);
    byte <<= 1;
  }
  enki_pin_write(pins[2], true);
}

/* Rows and columns are bytes, so a negative one is over 7 and does nothing. */
void matrix_row(const unsigned char *pins, unsigned char *rows, unsigned char row, unsigned char dots) {
  if (row > 7) return;
  rows[row] = dots;
  matrix_send(pins, row + 1, rows[row]);
}

void matrix_dot(const unsigned char *pins, unsigned char *rows, unsigned char row, unsigned char column, bool lit) {
  unsigned char mask = 0x80;
  if (row > 7 || column > 7) return;
  /* Shifting by a variable would call one of SDCC's routines, a call deeper. */
  while (column--) mask >>= 1;
  if (lit) rows[row] |= mask;
  else rows[row] &= ~mask;
  matrix_send(pins, row + 1, rows[row]);
}

void matrix_clear(const unsigned char *pins, unsigned char *rows) {
  unsigned char row;
  for (row = 0; row < 8; row++) {
    rows[row] = 0;
    matrix_send(pins, row + 1, 0);
  }
}

void matrix_start(const unsigned char *pins, unsigned char *rows) {
  unsigned char index;
  enki_pin_write(pins[2], true);
  for (index = 0; index < 3; index++) enki_pin_output(pins[index]);
  matrix_send(pins, 0x0F, 0); /* display test off */
  matrix_send(pins, 0x0B, 7); /* scan all 8 rows */
  matrix_send(pins, 0x09, 0); /* no digit font */
  matrix_send(pins, 0x0A, 7); /* brightness, 0 to 15 */
  matrix_clear(pins, rows);
  matrix_send(pins, 0x0C, 1); /* out of shutdown */
}
