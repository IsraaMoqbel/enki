/*
 * Enki's library, on a PIC18: SDCC's generic pointers can point into data EEPROM, and its libsdcc reads and writes
 * through them with routines for 8-bit or 16-bit EEPROM addresses, called by these names. The PIC18F4550's 256 bytes
 * of EEPROM take 8-bit addresses.
 */
#include "enki_private.h"

#ifdef __SDCC_pic16

#define EEPROM_ROUTINE(name, routine) \
  void name(void) __naked {           \
    __asm                             \
      extern  routine                 \
      goto    routine                 \
    __endasm;                         \
  }

EEPROM_ROUTINE(__eeprom_gptrload, ___eeprom8_gptrload)
EEPROM_ROUTINE(__eeprom_gptrget1, ___eeprom8_gptrget1)
EEPROM_ROUTINE(__eeprom_gptrget2, ___eeprom8_gptrget2)
EEPROM_ROUTINE(__eeprom_gptrget3, ___eeprom8_gptrget3)
EEPROM_ROUTINE(__eeprom_gptrget4, ___eeprom8_gptrget4)
EEPROM_ROUTINE(__eeprom_gptrput1, ___eeprom8_gptrput1)
EEPROM_ROUTINE(__eeprom_gptrput2, ___eeprom8_gptrput2)
EEPROM_ROUTINE(__eeprom_gptrput3, ___eeprom8_gptrput3)
EEPROM_ROUTINE(__eeprom_gptrput4, ___eeprom8_gptrput4)

#endif
