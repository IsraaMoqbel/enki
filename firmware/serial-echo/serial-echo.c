// Echoes each byte the ATmega328P's USART reads (the Uno's Serial on pins 0 and 1), at 9600 baud, 8N1, without an
// Arduino core, at 16 MHz. The receiver reads pin 0 (PD0), so the tests can check what the serial monitor puts there.
#include <avr/io.h>

int main(void) {
  // 16 MHz / (16 × 9600) − 1 = 103.
  UBRR0 = 103;
  UCSR0B = _BV(RXEN0) | _BV(TXEN0);
  for (;;) {
    while (!(UCSR0A & _BV(RXC0))) {
    }
    uint8_t byte = UDR0;
    while (!(UCSR0A & _BV(UDRE0))) {
    }
    UDR0 = byte;
  }
}
