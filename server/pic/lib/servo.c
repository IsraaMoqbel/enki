/* Enki's library: servo_attach() and servo_write(). The interrupt routine (isr.c) makes the pulses. */
#include "enki_private.h"

#ifdef ENKI_HAS_CCP

static unsigned char pins[SERVOS];

void servo_attach(unsigned char pin) {
  unsigned char index;
  for (index = 0; index < enki_servo_count; index++) {
    if (pins[index] == pin) return;
  }
  if (enki_servo_count == SERVOS) return;
  enki_pin_write(pin, false);
  enki_pin_output(pin);
  GIE = 0;
  index = enki_servo_count;
  pins[index] = pin;
  enki_servo_ports[index] = PORT_ADDRESS(pin);
  enki_servo_masks[index] = enki_mask(pin);
  enki_servo_widths_high[index] = 1472 >> 8;  // 90°
  enki_servo_widths_low[index] = 1472 & 0xFF;
  enki_servo_count++;
  if (index == 0) {
    // CCP2 compares with Timer1 and only interrupts. The first interrupt, about 256 µs from now, ends a frame.
    CCP2CON = 0x0A;
    enki_servo_step = 2;
    CCPR2H = TMR1H + 1;
    CCPR2L = TMR1L;
    CCP2IF = 0;
    CCP2IE = 1;
  }
  GIE = 1;
}

void servo_write(unsigned char pin, int angle) {
  unsigned char index;
  unsigned int width;
  if (angle < 0) angle = 0;
  if (angle > 180) angle = 180;
  // As Arduino's Servo library: 544 µs for 0°, 2400 µs for 180°.
  width = 544 + (unsigned long)angle * 1856 / 180;
  for (index = 0; index < enki_servo_count; index++) {
    if (pins[index] != pin) continue;
    GIE = 0;
    enki_servo_widths_high[index] = width >> 8;
    enki_servo_widths_low[index] = width;
    GIE = 1;
    return;
  }
}

#endif
