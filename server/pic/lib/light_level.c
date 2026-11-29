/* Enki's library: light_level(). */
#include "enki_private.h"

#ifdef ENKI_HAS_ADC

/*
 * A light sensor module's light level, 0 to 1023, higher in brighter light: its AO voltage falls as the light rises,
 * so the level is 1023 less what analog_read gives. It's worked out here rather than in the program because SDCC
 * 4.5.0's PIC14 port gets `1023 - analog_read(channel)` wrong where the difference goes on as a long, as it does to
 * serial_print_number or delay: it puts the difference in the reading's registers and writes 1023's high byte there
 * before it subtracts the reading's. Returned as it is here, the difference is right.
 */
unsigned int light_level(unsigned char channel) {
  return 1023 - analog_read(channel);
}

#endif
