/* Enki's library: the serial port (USART), in asynchronous mode with 8 data bits and no parity. */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

void serial_begin(unsigned long baud) {
  /* High baud rates (BRGH): SPBRG = 4 MHz / (16 × baud) − 1 (section 10.1), dividing by counting in SPBRG how many
   * times baud can be taken away, as SDCC's long divide takes 14 bytes of RAM of its own. SPEN and TRISC<7:6> make RC6
   * and RC7 the serial port's pins (section 10.0). */
  unsigned long left = 250000;
  for (SPBRG = 0xFF; left >= baud; left -= baud) SPBRG++;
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

#endif
