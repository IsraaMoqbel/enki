// Checks the ATmega32U4 simulation (the Leonardo's chip) without an Arduino core:
// - It starts as Arduino's core does, waiting for the PLL to lock.
// - PC7 (pin 13) toggles from timer 0's overflow interrupt: 16 MHz / 1024 / 256, about every 16 ms.
// - PC6 (pin 5) has PWM from timer 3's OC3A at a quarter on.
// - PB4 (pin 8) goes high while the ADC reads more than half scale on ADC8 (pin 4, A6), which needs MUX5.
// - PB5 (pin 9) goes high once INT6 (PE6, pin 7) has seen a falling edge.
// - Every pass of the main loop reports block 7 through GPIOR, like the flowchart debugger.
#include <avr/interrupt.h>
#include <avr/io.h>

ISR(TIMER0_OVF_vect) {
  PINC = _BV(PC7);  // Writing 1 to a PIN bit toggles the pin.
}

ISR(INT6_vect) {
  PORTB |= _BV(PB5);
}

int main(void) {
  PLLCSR = _BV(PINDIV);
  PLLCSR |= _BV(PLLE);
  while (!(PLLCSR & _BV(PLOCK))) {
  }

  DDRC = _BV(PC7) | _BV(PC6);
  DDRB = _BV(PB4) | _BV(PB5);

  TCCR0B = _BV(CS02) | _BV(CS00);  // Clock / 1024.
  TIMSK0 = _BV(TOIE0);

  TCCR3A = _BV(COM3A1) | _BV(WGM30);  // 8-bit phase-correct PWM on OC3A.
  TCCR3B = _BV(CS31) | _BV(CS30);     // Clock / 64.
  OCR3A = 64;

  PORTE = _BV(PE6);  // Pull-up.
  EICRB = _BV(ISC61);  // INT6 on a falling edge.
  EIMSK = _BV(INT6);

  ADCSRB = _BV(MUX5);
  ADMUX = _BV(REFS0);  // AVCC reference; with MUX5, ADC8.
  ADCSRA = _BV(ADEN) | _BV(ADPS2) | _BV(ADPS1) | _BV(ADPS0);  // Enable, ADC clock / 128.
  sei();

  for (;;) {
    GPIOR1 = 7;
    GPIOR2 = 0;
    GPIOR0 = 1;
    ADCSRA |= _BV(ADSC);
    while (ADCSRA & _BV(ADSC)) {
    }
    if (ADC > 512) {
      PORTB |= _BV(PB4);
    } else {
      PORTB &= ~_BV(PB4);
    }
  }
}
