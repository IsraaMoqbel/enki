/* Enki's library: read_distance_cm(), for an HC-SR04 ultrasonic sensor. */
#include <delay.h>
#include "enki_private.h"

#ifdef ENKI_HAS_TIMER1

/* No echo within 30 ms (about 5 m) means nothing is there. */
#define TIMEOUT 30000

long read_distance_cm(unsigned char trig, unsigned char echo) {
  // The echo pin is polled directly and timed by Timer1's microseconds, so each check takes only a few.
  unsigned char port = PORT_ADDRESS(echo);
  unsigned char mask = enki_mask(echo);
  unsigned int start;
  enki_pin_output(trig);
  enki_pin_input(echo);
  // A 10 µs pulse on TRIG starts a measurement; ECHO then stays high for 58 µs per cm.
  enki_pin_write(trig, true);
  delay_us(10);
  enki_pin_write(trig, false);
  start = enki_timer1();
  while (!(PORT(port) & mask)) {
    if (enki_timer1() - start > TIMEOUT) return 0;
  }
  start = enki_timer1();
  while (PORT(port) & mask) {
    if (enki_timer1() - start > TIMEOUT) return 0;
  }
  return (enki_timer1() - start) / 58;
}

#endif
