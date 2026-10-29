/* Enki's library: analog_write(), by PWM on CCP1 (RC2) or CCP2 (RC1). */
#include "enki_private.h"

#ifdef ENKI_HAS_CCP

void analog_write(unsigned char pin, unsigned char value) {
  // A period is (PR2 + 1) × 4 = 1000 steps of the duty cycle (PR2 = 249, with a 1:4 prescaler: 1 kHz).
  unsigned int duty = ((unsigned long)value * 1000 + 127) / 255;
  unsigned char high = duty >> 2;
  unsigned char low = (duty & 3) << 4;
  if (!TMR2ON) {
    PR2 = 249;
    T2CON = 0x05;
  }
  enki_pin_output(pin);
  if (pin == PIN_RC2) {
    CCPR1L = high;
    CCP1CON = 0x0C | low;
  } else if (pin == PIN_RC1) {
    CCPR2L = high;
    CCP2CON = 0x0C | low;
  }
}

#endif
