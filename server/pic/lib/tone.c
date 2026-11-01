/* Enki's library: tone() and no_tone(), by Timer0 interrupts. */
#include "enki_private.h"

/* Timer0 counts instruction cycles with no prescaler. Adding to TMR0 holds it back TMR0_FIXED counts, which the
 * reload makes up for. */
#define TMR0_FIXED 3

static unsigned char playing_pin = 0xFF;
static unsigned int playing_frequency;

void tone(unsigned char pin, unsigned int frequency) {
  unsigned int half;
  unsigned char count, period, remainder;
  if (pin == playing_pin && frequency == playing_frequency) return;
  if (playing_pin != 0xFF && playing_pin != pin) no_tone(playing_pin);
  if (frequency < 8) {
    no_tone(pin);
    return;
  }
  // Half a period in µs, split into `count` Timer0 overflows of `period` µs, the last of them `remainder` µs longer
  // (at most 256 in all).
  half = (500000UL + frequency / 2) / frequency;
  count = (half + 249) / 250;
  period = half / count;
  remainder = half - period * count;
  TMR0IE = 0;
  playing_pin = pin;
  playing_frequency = frequency;
  enki_tone_port = LAT_ADDRESS(pin);
  enki_tone_mask = enki_mask(pin);
  enki_tone_overflows = count;
  enki_tone_left = count;
  enki_tone_reload = 256 - period + TMR0_FIXED;
  enki_tone_last_reload = 256 - period - remainder + TMR0_FIXED;
#ifdef __SDCC_pic16
  T0CON = 0xC8;  // Timer0 on, 8 bits, on instruction cycles, without a prescaler
  enki_pin_output(pin);
  TMR0L = count == 1 ? enki_tone_last_reload : enki_tone_reload;
#else
  OPTION_REG = (OPTION_REG & 0xC0) | 0x08;  // Timer0 on instruction cycles, the prescaler to the watchdog
  enki_pin_output(pin);
  TMR0 = count == 1 ? enki_tone_last_reload : enki_tone_reload;
#endif
  TMR0IF = 0;
  TMR0IE = 1;
}

void no_tone(unsigned char pin) {
  if (pin != playing_pin) return;
  TMR0IE = 0;
  enki_pin_write(pin, false);
  playing_pin = 0xFF;
  playing_frequency = 0;
}
