/* Enki's library: an LED matrix of 8×8 modules in a row, each on a MAX7219, sent its registers a bit at a time on any
 * three pins. */
#include "enki_private.h"

/*
 * Each module passes what it's sent on to the next, so the last module's word goes first. Each call goes at most
 * three deeper (matrix_clear, matrix_send, then enki_pin_write), within the PIC16's return stack.
 */
void matrix_send(const unsigned char *pins, unsigned char modules, unsigned char module, unsigned char address,
                 unsigned char value) {
  /* The pins once, as each read through the pointer calls one of SDCC's routines. */
  unsigned char din = pins[0], clk = pins[1], bit, byte, sent, m = modules;
  enki_pin_write(pins[2], false);
  while (m--) {
    sent = module == MATRIX_ALL || m == module;
    /* The address goes first, then the value, top bit first; a module sent neither gets a no-op (address 0). */
    byte = sent ? address : 0;
    for (bit = 0; bit < 16; bit++) {
      if (bit == 8) byte = sent ? value : 0;
      enki_pin_write(din, (byte & 0x80) != 0);
      enki_pin_write(clk, true);
      enki_pin_write(clk, false);
      byte <<= 1;
    }
  }
  enki_pin_write(pins[2], true);
}

/* Modules, rows and columns are bytes, so a negative one is too big and does nothing. */
void matrix_row(const unsigned char *pins, unsigned char modules, unsigned char *rows, unsigned char module,
                unsigned char row, unsigned char dots) {
  if (module >= modules || row > 7) return;
  rows[(module << 3) + row] = dots;
  matrix_send(pins, modules, module, row + 1, dots);
}

void matrix_dot(const unsigned char *pins, unsigned char modules, unsigned char *rows, unsigned char row,
                unsigned char column, bool lit) {
  unsigned char mask = 0x80, module = column >> 3, index;
  if (row > 7 || module >= modules) return;
  column &= 7;
  /* Shifting by a variable would call one of SDCC's routines, a call deeper. */
  while (column--) mask >>= 1;
  index = (module << 3) + row;
  if (lit) rows[index] |= mask;
  else rows[index] &= ~mask;
  matrix_send(pins, modules, module, row + 1, rows[index]);
}

/* Each row goes to every module at once. */
void matrix_clear(const unsigned char *pins, unsigned char modules, unsigned char *rows) {
  unsigned char row;
  for (row = 0; row < modules << 3; row++) rows[row] = 0;
  for (row = 0; row < 8; row++) matrix_send(pins, modules, MATRIX_ALL, row + 1, 0);
}

void matrix_start(const unsigned char *pins, unsigned char modules, unsigned char *rows) {
  unsigned char index;
  enki_pin_write(pins[2], true);
  for (index = 0; index < 3; index++) enki_pin_output(pins[index]);
  matrix_send(pins, modules, MATRIX_ALL, 0x0F, 0); /* display test off */
  matrix_send(pins, modules, MATRIX_ALL, 0x0B, 7); /* scan all 8 rows */
  matrix_send(pins, modules, MATRIX_ALL, 0x09, 0); /* no digit font */
  matrix_send(pins, modules, MATRIX_ALL, 0x0A, 7); /* brightness, 0 to 15 */
  matrix_clear(pins, modules, rows);
  matrix_send(pins, modules, MATRIX_ALL, 0x0C, 1); /* out of shutdown */
}
