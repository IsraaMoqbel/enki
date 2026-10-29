/*
 * Enki's library: delay(), timed by micros() so interrupts don't make it longer. A chip without Timer1 waits in
 * delay_ms's loops instead, and a tone playing meanwhile makes the wait a little longer.
 */
#include <delay.h>
#include "enki_private.h"

void delay(unsigned long ms) {
#ifdef ENKI_HAS_TIMER1
  /* A millisecond at a time, without multiplying: SDCC's long multiply takes 26 bytes of RAM of its own. */
  unsigned long start = micros();
  while (ms) {
    if (micros() - start < 1000) continue;
    start += 1000;
    ms--;
  }
#else
  while (ms >= 60000) {
    delay_ms(60000);
    ms -= 60000;
  }
  delay_ms(ms);
#endif
}
