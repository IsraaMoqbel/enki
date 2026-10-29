/*
 * Enki's library: delay(), timed by micros() so interrupts don't make it longer. A chip without Timer1 waits in
 * delay_ms's loops instead, and a tone playing meanwhile makes the wait a little longer.
 */
#include <delay.h>
#include "enki_private.h"

void delay(unsigned long ms) {
#ifdef ENKI_HAS_TIMER1
  unsigned long start = micros();
  unsigned long length = ms * 1000;
  while (micros() - start < length);
#else
  while (ms >= 60000) {
    delay_ms(60000);
    ms -= 60000;
  }
  delay_ms(ms);
#endif
}
