/* Enki's library: lines typed in the serial monitor, from what the interrupt routine keeps (serial_read.c). */
#include "enki_private.h"

#ifdef ENKI_HAS_USART

/* A line with no newline or carriage return ends this many Timer1 overflows (65.5 ms each) after its last byte. */
#define PAUSE 2
#define ENDS_LINE(byte) ((byte) == '\n' || (byte) == '\r')

/* "" until a line comes, as a While loop in setup() can check it before anything's been read. */
char serial_line[SERIAL_LINE + 1] = "";

bool serial_read_line(void) {
  unsigned char came, end, length = 0;
  enki_serial_listen();
  serial_line[0] = 0;
  /* What has come so far: the interrupt routine can add more while this runs. */
  came = enki_serial_head;
  /* The endings after the last line: with both, the second ends an empty line, which isn't one. */
  while (enki_serial_tail != came && ENDS_LINE(enki_serial_kept[enki_serial_tail])) {
    enki_serial_tail = SERIAL_NEXT(enki_serial_tail);
  }
  if (enki_serial_tail == came) return false;
  for (end = enki_serial_tail; end != came && !ENDS_LINE(enki_serial_kept[end]); end = SERIAL_NEXT(end)) continue;
  /* A line without an ending ends once nothing more has come for a while. */
  if (end == came && (unsigned char)((unsigned char)enki_timer1_overflows - enki_serial_at) < PAUSE) return false;
  /* Its first SERIAL_LINE characters; the rest are dropped. */
  for (; enki_serial_tail != end; enki_serial_tail = SERIAL_NEXT(enki_serial_tail)) {
    if (length < SERIAL_LINE) serial_line[length++] = enki_serial_kept[enki_serial_tail];
  }
  serial_line[length] = 0;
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
