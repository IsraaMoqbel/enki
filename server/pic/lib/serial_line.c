/* Enki's library: lines typed in the serial monitor, received by the interrupt routine (isr.c) as they come. */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

/* A line with no newline or carriage return ends this many Timer1 overflows (65.5 ms each) after its last byte. */
#define PAUSE 2

/* "" until a line comes, as a While loop in setup() can check it before anything's been read. */
char serial_line[SERIAL_LINE + 1] = "";
/* The next line, as the interrupt routine receives it. */
static volatile char typing[SERIAL_LINE];

bool serial_read_line(void) {
  unsigned char i;
  if (!RCIE) {
    enki_serial_typing = typing;
    enki_serial_length = 0;
    enki_serial_ended = false;
    RCIE = 1;
    PEIE = 1;
  }
  serial_line[0] = 0;
  if (!enki_serial_length) return false;
  if (!enki_serial_ended) {
    if ((unsigned char)((unsigned char)enki_timer1_overflows - enki_serial_at) < PAUSE) return false;
    // The interrupt routine leaves the line alone from here, as it does one that has ended.
    enki_serial_ended = true;
  }
  for (i = 0; i < enki_serial_length; i++) serial_line[i] = typing[i];
  serial_line[i] = 0;
  enki_serial_length = 0;
  enki_serial_ended = false;
  return true;
}

bool serial_line_is(const char *text) {
  unsigned char i = 0;
  while (serial_line[i] == *text) {
    if (!*text) return true;
    i++;
    text++;
  }
  return false;
}

#endif
