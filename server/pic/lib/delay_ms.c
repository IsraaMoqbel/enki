/*
 * Enki's delays (delay.h). They wait in assembly loops whose sizes the preprocessor works out from _XTAL_FREQ, so
 * each takes a known number of instruction cycles (FOSC / 4). The *_FIXED numbers are what SDCC's code around the
 * loops takes, measured on Enki's simulator; server/server.test.ts checks the delays. They differ by chip: gpasm's
 * BANKSEL is one instruction on the PIC16F84A, which has two banks, and on the PIC18F4550 (MOVLB), and two on the
 * PIC16F877A, which has four; and SDCC's PIC18 code is its own.
 */
#include <delay.h>

/* A PIC16 jumps with GOTO, and two cycles fit in a GOTO to the next instruction; a PIC18 branches with BRA, which
 * takes two cycles too, and names the bank (B) of a register BSR reaches. The loops take the same cycles on both. */
#ifdef __SDCC_pic16
#define JUMP BRA
#define TWO_CYCLES BRA $ + 2
#define BANKED , B
#else
#define JUMP GOTO
#define TWO_CYCLES GOTO $ + 1
#define BANKED
#endif

#if defined(__SDCC_PIC16F84A)
#define MS_FIXED 13
#define CALL_FIXED 16
#define SHORT_CYCLES 44
#define LONG_CYCLES 61
/* SDCC's code for a chunk takes 17 cycles; 3 cycles of padding make it a whole number of 4 µs passes. */
#define CHUNK_CYCLES 20
#define CHUNK_PAD 3
#elif defined(__SDCC_pic16)
#define MS_FIXED 11
#define CALL_FIXED 33
#define SHORT_CYCLES 77
#define LONG_CYCLES 90
/* SDCC's code for a chunk takes 22 cycles; 2 cycles of padding make it a whole number of 4 µs passes. */
#define CHUNK_CYCLES 24
#define CHUNK_PAD 2
#else
#define MS_FIXED 16
#define CALL_FIXED 23
#define SHORT_CYCLES 60
#define LONG_CYCLES 82
#define CHUNK_CYCLES 28
#define CHUNK_PAD 0
#endif

#define CYCLES_PER_MS (_XTAL_FREQ / 4000)
#define CYCLES_PER_US (_XTAL_FREQ / 4000000)

/* The loop counters, in one array so they share a bank: count[0] for inner loops, count[1] for outer ones. */
static unsigned char count[2];

/*
 * A loop of n cycles is OUTER(n) passes of an inner loop of INNER(n), then PAD(n) cycles of padding:
 * OUTER × (3 × INNER + 4) − 1 + PAD.
 */
#define OUTER(n) ((n) / 769 + 1)
#define INNER(n) (((n) + 1 - 4 * OUTER(n)) / (3 * OUTER(n)))
#define PAD(n) (((n) + 1 - 4 * OUTER(n)) % (3 * OUTER(n)))

/* Each millisecond's loop leaves MS_FIXED cycles for the C loop around it; the first also leaves CALL_FIXED for the
 * call and the return. */
#define REST (CYCLES_PER_MS - MS_FIXED)
#define FIRST (CYCLES_PER_MS - MS_FIXED - CALL_FIXED)

void delay_ms(unsigned int ms) {
  if (!ms) return;
  __asm
    BANKSEL _count
    MOVLW   OUTER(FIRST)
    MOVWF   _count + 1 BANKED
  delay_ms_first_outer:
    MOVLW   INNER(FIRST)
    MOVWF   _count BANKED
  delay_ms_first_inner:
    DECFSZ  _count, F BANKED
    JUMP    delay_ms_first_inner
    DECFSZ  _count + 1, F BANKED
    JUMP    delay_ms_first_outer
#if PAD(FIRST) & 1
    NOP
#endif
#if PAD(FIRST) & 2
    TWO_CYCLES
#endif
#if PAD(FIRST) & 4
    TWO_CYCLES
    TWO_CYCLES
#endif
#if PAD(FIRST) & 8
    TWO_CYCLES
    TWO_CYCLES
    TWO_CYCLES
    TWO_CYCLES
#endif
  __endasm;
  while (--ms) {
    __asm
      BANKSEL _count
      MOVLW   OUTER(REST)
      MOVWF   _count + 1 BANKED
    delay_ms_outer:
      MOVLW   INNER(REST)
      MOVWF   _count BANKED
    delay_ms_inner:
      DECFSZ  _count, F BANKED
      JUMP    delay_ms_inner
      DECFSZ  _count + 1, F BANKED
      JUMP    delay_ms_outer
#if PAD(REST) & 1
      NOP
#endif
#if PAD(REST) & 2
      TWO_CYCLES
#endif
#if PAD(REST) & 4
      TWO_CYCLES
      TWO_CYCLES
#endif
#if PAD(REST) & 8
      TWO_CYCLES
      TWO_CYCLES
      TWO_CYCLES
      TWO_CYCLES
#endif
    __endasm;
  }
}

/* Waits count[0] passes (256 when it's 0) of 4 µs each. */
static void wait_passes(void) {
  __asm
    BANKSEL _count
  delay_us_pass:
#if CYCLES_PER_US > 1
    MOVLW   (4 * CYCLES_PER_US - 4) / 3
    MOVWF   _count + 1 BANKED
  delay_us_padding:
    DECFSZ  _count + 1, F BANKED
    JUMP    delay_us_padding
#endif
    NOP
    DECFSZ  _count, F BANKED
    JUMP    delay_us_pass
  __endasm;
}

/*
 * What SDCC's code around the loops takes, in microseconds: a call under 256 µs (SHORT_FIXED), a longer call
 * (LONG_FIXED), and each 1024 µs chunk of a longer call (CHUNK_FIXED).
 */
#define SHORT_FIXED (SHORT_CYCLES / CYCLES_PER_US)
#define LONG_FIXED (LONG_CYCLES / CYCLES_PER_US)
#define CHUNK_FIXED (CHUNK_CYCLES / CYCLES_PER_US)

void delay_us(unsigned int us) {
  unsigned char low = us;
  // Under 256 µs, 8-bit arithmetic keeps the call short.
  if (!(us >> 8)) {
    if (low <= SHORT_FIXED) return;
    count[0] = (unsigned char)(low - SHORT_FIXED) >> 2;
    if (count[0]) wait_passes();
    return;
  }
  us -= LONG_FIXED;
  while (us >= 1024) {
#if CHUNK_PAD
    __asm
#if CHUNK_PAD & 1
      NOP
#endif
#if CHUNK_PAD & 2
      TWO_CYCLES
#endif
    __endasm;
#endif
    us -= 1024;
    count[0] = (1024 - CHUNK_FIXED) / 4;
    wait_passes();
  }
  // us / 4 from its two bytes: SDCC 4.5.0 stores a half-shifted value for `count[0] = us >> 2`.
  count[0] = ((unsigned char)(us >> 8) << 6) | ((unsigned char)us >> 2);
  if (count[0]) wait_passes();
}
