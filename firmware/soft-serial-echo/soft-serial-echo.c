// A serial port in software on the Uno's pins 10 (RX, PB2) and 11 (TX, PB3), at 9600 baud, 8N1, as Arduino's
// SoftwareSerial does it, without an Arduino core, at 16 MHz: each byte goes out on TX a bit at a time with interrupts
// off, and one comes in at a pin change interrupt on RX's start bit, read a bit at a time in the middle of each bit.
// It sends "ready\n", then echoes what it reads. Like SoftwareSerial, it's half duplex: a byte that comes while it
// sends one is lost.
#include <avr/interrupt.h>
#include <avr/io.h>
#include <util/delay.h>

#define BIT_US (1000000.0 / 9600)

static volatile uint8_t buffer[16];
static volatile uint8_t head, tail;

static void send(uint8_t byte) {
  uint8_t sreg = SREG;
  cli();
  PORTB &= ~_BV(PB3);
  _delay_us(BIT_US);
  for (uint8_t bit = 0; bit < 8; bit++) {
    if (byte & 1) PORTB |= _BV(PB3);
    else PORTB &= ~_BV(PB3);
    byte >>= 1;
    _delay_us(BIT_US);
  }
  PORTB |= _BV(PB3);
  _delay_us(BIT_US);
  SREG = sreg;
}

ISR(PCINT0_vect) {
  if (PINB & _BV(PB2)) return;
  _delay_us(BIT_US * 1.5);
  uint8_t byte = 0;
  for (uint8_t bit = 0; bit < 8; bit++) {
    byte >>= 1;
    if (PINB & _BV(PB2)) byte |= 0x80;
    _delay_us(BIT_US);
  }
  buffer[head] = byte;
  head = (head + 1) % sizeof buffer;
  // The stop bit, so its rise isn't taken for another start.
  _delay_us(BIT_US / 2);
  PCIFR = _BV(PCIF0);
}

int main(void) {
  // High first, then an output, as SoftwareSerial does, so TX isn't low for a moment.
  PORTB |= _BV(PB3) | _BV(PB2);
  DDRB |= _BV(PB3);
  PCMSK0 = _BV(PCINT2);
  PCICR = _BV(PCIE0);
  sei();
  for (const char *text = "ready\n"; *text; text++) send(*text);
  for (;;) {
    if (head == tail) continue;
    send(buffer[tail]);
    tail = (tail + 1) % sizeof buffer;
  }
}
