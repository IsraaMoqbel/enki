// Checks the ATmega328P's data EEPROM (the Uno's) without an Arduino core, at 16 MHz, as its datasheet describes it.
// Each run:
// - Adds 1 to the count at address 0, with pin 8 (PB0) high while the write (an erase and write) is under way: 3.4 ms.
// - Address 1: erased only, with pin 9 (PB1) high while that's under way (1.8 ms), then 0x5A written only, with pin 10
//   (PB2) high (1.8 ms): 0x5A.
// - Address 2: 0xF0, then 0x3C written only, which clears the bits it has clear but sets none: 0x30.
// - Address 3: 0x00, then erased only: 0xFF.
// - Address 4: 0x11; then EEPE set without EEMPE (0x22), 6 cycles after EEMPE (0x33), and with EEMPE at once (0x44),
//   none of which writes: 0x11.
// - Address 5: 0x77, written at EEAR 0x405, whose bits above the EEPROM's 1 KB the chip hasn't got.
// - Addresses 6–8: 0xA0, 0xA1 and 0xA2, each written by the EE READY interrupt, with pin 11 (PB3) high from enabling
//   it until it has nothing more to write: 3 × 3.4 ms.
// - Address 9: 0x99. While it's being written, EEAR is set to 4 and EERE set, neither of which does anything; EEDR and
//   EEARL then go to addresses 10 and 11: 0x99 and 9.
// Then pin 13 (PB5) goes high.
#include <avr/interrupt.h>
#include <avr/io.h>

#define ERASE_AND_WRITE 0
#define ERASE_ONLY _BV(EEPM0)
#define WRITE_ONLY _BV(EEPM1)

static void wait(void) {
  while (EECR & _BV(EEPE)) {
  }
}

static uint8_t read(uint16_t address) {
  wait();
  EEAR = address;
  EECR |= _BV(EERE);
  return EEDR;
}

// As the datasheet's example does it, with interrupts off between EEMPE and EEPE.
static void write(uint16_t address, uint8_t value, uint8_t mode) {
  wait();
  EECR = mode;
  EEAR = address;
  EEDR = value;
  cli();
  EECR |= _BV(EEMPE);
  EECR |= _BV(EEPE);
  sei();
}

// Writes with `pin` of port B high until the write ends.
static void timed(uint8_t pin, uint16_t address, uint8_t value, uint8_t mode) {
  wait();
  PORTB |= _BV(pin);
  write(address, value, mode);
  wait();
  PORTB &= ~_BV(pin);
}

static volatile uint8_t written;

ISR(EE_READY_vect) {
  if (written < 3) {
    EEAR = 6 + written;
    EEDR = 0xA0 + written;
    EECR |= _BV(EEMPE);
    EECR |= _BV(EEPE);
    written++;
  } else {
    EECR &= ~_BV(EERIE);
    PORTB &= ~_BV(PB3);
  }
}

int main(void) {
  DDRB = _BV(PB0) | _BV(PB1) | _BV(PB2) | _BV(PB3) | _BV(PB5);
  sei();

  timed(PB0, 0, read(0) + 1, ERASE_AND_WRITE);

  timed(PB1, 1, 0, ERASE_ONLY);
  timed(PB2, 1, 0x5A, WRITE_ONLY);
  write(2, 0xF0, ERASE_AND_WRITE);
  write(2, 0x3C, WRITE_ONLY);
  write(3, 0x00, ERASE_AND_WRITE);
  write(3, 0, ERASE_ONLY);

  write(4, 0x11, ERASE_AND_WRITE);
  wait();
  EECR = ERASE_AND_WRITE;
  EEDR = 0x22;
  EECR |= _BV(EEPE);
  wait();
  EEDR = 0x33;
  cli();
  EECR |= _BV(EEMPE);
  __builtin_avr_delay_cycles(4);
  EECR |= _BV(EEPE);
  sei();
  wait();
  EEDR = 0x44;
  cli();
  EECR = _BV(EEMPE) | _BV(EEPE);
  sei();

  write(0x405, 0x77, ERASE_AND_WRITE);

  wait();
  PORTB |= _BV(PB3);
  EECR |= _BV(EERIE);
  while (EECR & _BV(EERIE)) {
  }

  write(9, 0x99, ERASE_AND_WRITE);
  EEAR = 4;
  EECR |= _BV(EERE);
  wait();
  uint8_t data = EEDR;
  uint8_t low = EEARL;
  write(10, data, ERASE_AND_WRITE);
  write(11, low, ERASE_AND_WRITE);
  wait();

  PORTB |= _BV(PB5);
  for (;;) {
  }
}
