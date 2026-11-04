// Checks the ATmega32U4's Timer4 (the Leonardo's PWM on pins 13 and 6) without an Arduino core, clocked by the
// system clock / 64 with TOP (OCR4C) at 255:
// - With PE6 (pin 7) high at the start, phase and frequency correct PWM, as Arduino's core uses; held low, fast PWM.
// - OC4A (PC7, pin 13) is high for OCR4A = 64 of 255 counts.
// - OC4D (PD7, pin 6) is high for OCR4D = 192, and ~OC4D (PD6, pin 12) is its inverse (COM4D1:0 = 01).
// - PB4 (pin 8) toggles at each overflow, and PB5 (pin 9) at each compare match on channel A.
#include <avr/interrupt.h>
#include <avr/io.h>

ISR(TIMER4_OVF_vect) {
  PINB = _BV(PB4);  // Writing 1 to a PIN bit toggles the pin.
}

ISR(TIMER4_COMPA_vect) {
  PINB = _BV(PB5);
}

int main(void) {
  PORTE = _BV(PE6);  // Pull-up.
  DDRB = _BV(PB4) | _BV(PB5);
  DDRC = _BV(PC7);
  DDRD = _BV(PD7) | _BV(PD6);

  OCR4A = 64;
  OCR4D = 192;
  // TCCR4C's top four bits are shadows of TCCR4A's COM4A and COM4B bits, so it's written first.
  TCCR4C = _BV(COM4D0) | _BV(PWM4D);
  TCCR4A = _BV(COM4A1) | _BV(PWM4A);
  if (PINE & _BV(PE6)) TCCR4D = _BV(WGM40);
  TIMSK4 = _BV(TOIE4) | _BV(OCIE4A);
  TCCR4B = _BV(CS42) | _BV(CS41) | _BV(CS40);  // Clock / 64.
  sei();

  for (;;) {
  }
}
