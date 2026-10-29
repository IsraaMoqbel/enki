// Checks the ATtiny85 simulation without an Arduino core:
// - PB0 toggles from timer 0's compare-match interrupt: 8 MHz / 1024 / 78, about every 10 ms.
// - PB1 goes high while the ADC reads more than half scale on ADC3 (PB3).
// - Every pass of the main loop reports block 7 through GPIOR, like the flowchart debugger.
#include <avr/interrupt.h>
#include <avr/io.h>

ISR(TIMER0_COMPA_vect) {
  PINB = _BV(PB0);  // Writing 1 to a PIN bit toggles the pin.
}

int main(void) {
  DDRB = _BV(PB0) | _BV(PB1);

  TCCR0A = _BV(WGM01);  // Clear timer on compare match.
  OCR0A = 77;
  TCCR0B = _BV(CS02) | _BV(CS00);  // Clock / 1024.
  TIMSK = _BV(OCIE0A);

  ADMUX = 3;  // VCC reference, ADC3.
  ADCSRA = _BV(ADEN) | _BV(ADPS2) | _BV(ADPS1);  // Enable, ADC clock / 64.
  sei();

  for (;;) {
    GPIOR1 = 7;
    GPIOR2 = 0;
    GPIOR0 = 1;
    ADCSRA |= _BV(ADSC);
    while (ADCSRA & _BV(ADSC)) {
    }
    if (ADC > 512) {
      PORTB |= _BV(PB1);
    } else {
      PORTB &= ~_BV(PB1);
    }
  }
}
