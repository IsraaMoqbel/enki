/* Enki's library: what comes from the serial monitor, kept by the interrupt routine (isr.c) until the program reads it,
 * as Arduino's Serial keeps it. A file of its own, so only programs that read have the ring. */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

volatile unsigned char enki_serial_kept[SERIAL_BUFFER];

/* From the program's first read on, the interrupt routine keeps each byte that comes. */
void enki_serial_listen(void) {
  if (RCIE) return;
  enki_serial_buffer = enki_serial_kept;
  RCIE = 1;
  PEIE = 1;
}

bool serial_available(void) {
  enki_serial_listen();
  return enki_serial_head != enki_serial_tail;
}

int serial_read(void) {
  unsigned char byte;
  enki_serial_listen();
  if (enki_serial_head == enki_serial_tail) return -1;
  byte = enki_serial_kept[enki_serial_tail];
  enki_serial_tail = SERIAL_NEXT(enki_serial_tail);
  return byte;
}

#endif
