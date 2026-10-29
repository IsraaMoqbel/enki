/* Enki's library: the serial port (USART), in asynchronous mode with 8 data bits and no parity. */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

void serial_begin(unsigned long baud) {
  /* High baud rates (BRGH): SPBRG = 4 MHz / (16 × baud) − 1 (section 10.1). SPEN and TRISC<7:6> make RC6 and RC7 the
   * serial port's pins (section 10.0). */
  SPBRG = 250000UL / baud - 1;
  BRGH = 1;
  TRISC6 = 1;
  TRISC7 = 1;
  SPEN = 1;
  TXEN = 1;
  CREN = 1;
}

void serial_write(unsigned char byte) {
  while (!TXIF) continue;
  TXREG = byte;
}

void serial_print_text(const char *text) {
  while (*text) serial_write(*text++);
}

void serial_new_line(void) {
  serial_write('\r');
  serial_write('\n');
}

bool serial_available(void) {
  return RCIF;
}

int serial_read(void) {
  /* A byte that finds RCREG full sets OERR, which stops the receiver until CREN is cleared (section 10.2.2). */
  if (OERR) {
    CREN = 0;
    CREN = 1;
  }
  if (!RCIF) return -1;
  return RCREG;
}

#endif
