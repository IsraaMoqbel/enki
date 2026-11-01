/*
 * Enki's start-up code for PIC18 programs, which the compile server links into each one. The chip starts at 0x0000,
 * which jumps here. It clears RAM, so variables without a start value start at 0 as C says; copies the start values of
 * the variables that have one; sets up SDCC's stack, which grows down from _stack_end (a 256-byte section in SDCC's
 * libsdcc) with FSR1 and keeps each function's frame in FSR2; and calls main(), which shouldn't return.
 *
 * It's assembly: SDCC 4.5.0 crashes compiling the copy as C.
 */

/* Registers the assembly works with, by address, as it can't use the C names of the chip's header. */
#define TABLAT 0xFF5
#define TBLPTRL 0xFF6
#define TBLPTRH 0xFF7
#define TBLPTRU 0xFF8
#define FSR0L 0xFE9
#define FSR0H 0xFEA
#define POSTINC0 0xFEE
#define FSR1L 0xFE1
#define FSR1H 0xFE2
#define POSTDEC1 0xFE5
#define FSR2L 0xFD9
#define FSR2H 0xFDA
#define POSTDEC2 0xFDD
#define EECON1 0xFA6

extern void main(void);

/* A variable with a start value, so gplink always writes the table: with none, _cinit wouldn't exist. */
static unsigned char started = 1;

void enki_startup(void) __naked;

/* The reset vector: SDCC puts this function's body at 0x0000, so it only jumps on, past the interrupt vectors. */
void enki_reset(void) __naked __interrupt(0) {
  __asm
    goto    _enki_startup
  __endasm;
}

void enki_startup(void) __naked {
  __asm
    extern  _sram_end
    extern  _stack
    extern  _stack_end
    extern  _cinit

    ; RAM from 0x000 to _sram_end, which SDCC defines with main(), 4 bytes a pass.
    lfsr    0, 0x000
    movlw   high(_sram_end + 1)
  enki_clear:
    clrf    POSTINC0, a
    clrf    POSTINC0, a
    clrf    POSTINC0, a
    clrf    POSTINC0, a
    cpfseq  FSR0H, a
    bra     enki_clear

    ; Table reads reach program memory: EEPGD set, CFGS clear (both unknown at power-on).
    bsf     EECON1, 7, a
    bcf     EECON1, 6, a

    ; The table of start values gplink writes at _cinit: how many there are (2 bytes), then for each, the address
    ; of its bytes in program memory, the address of the variable in RAM and how many bytes it has, 4 bytes each,
    ; low byte first. FSR1 counts the entries left and FSR2 the bytes of one; FSR0 is where they go. The stack is
    ; free until main(), so it keeps the source (_stack + 0 to 2) and the place in the table (_stack + 3 to 5).
    movlw   low(_cinit)
    movwf   TBLPTRL, a
    movlw   high(_cinit)
    movwf   TBLPTRH, a
    movlw   upper(_cinit)
    movwf   TBLPTRU, a
    tblrd*+
    movff   TABLAT, FSR1L
    tblrd*+
    movff   TABLAT, FSR1H
  enki_entry:
    movf    FSR1L, w, a
    iorwf   FSR1H, w, a
    bz      enki_entries_done
    tblrd*+
    movff   TABLAT, _stack + 0
    tblrd*+
    movff   TABLAT, _stack + 1
    tblrd*+
    movff   TABLAT, _stack + 2
    tblrd*+
    tblrd*+
    movff   TABLAT, FSR0L
    tblrd*+
    movff   TABLAT, FSR0H
    tblrd*+
    tblrd*+
    tblrd*+
    movff   TABLAT, FSR2L
    tblrd*+
    movff   TABLAT, FSR2H
    tblrd*+
    tblrd*+
    movff   TBLPTRL, _stack + 3
    movff   TBLPTRH, _stack + 4
    movff   TBLPTRU, _stack + 5
    movff   _stack + 0, TBLPTRL
    movff   _stack + 1, TBLPTRH
    movff   _stack + 2, TBLPTRU
  enki_copy:
    movf    FSR2L, w, a
    iorwf   FSR2H, w, a
    bz      enki_copied
    tblrd*+
    movff   TABLAT, POSTINC0
    ; Reading POSTDEC2 counts FSR2 down across both its bytes. What it reads, in RAM, is thrown away.
    movf    POSTDEC2, w, a
    bra     enki_copy
  enki_copied:
    movff   _stack + 3, TBLPTRL
    movff   _stack + 4, TBLPTRH
    movff   _stack + 5, TBLPTRU
    movf    POSTDEC1, w, a
    bra     enki_entry
  enki_entries_done:

    lfsr    1, _stack_end
    lfsr    2, _stack_end
  __endasm;
  started = 1;
  main();
  __asm
  enki_end:
    bra     enki_end
  __endasm;
}
