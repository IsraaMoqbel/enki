/*
 * Enki's library: enki_start() and the interrupt routine, for the PIC16F877A and PIC18F4550 on a 4 MHz crystal, where
 * an instruction cycle is a microsecond. Each library file is its own object in an archive, so a program links only
 * what it uses: SDCC gives every function RAM of its own, and a PIC16 has little. A PIC18 answers every interrupt at
 * 0x0008 while RCON's IPEN is clear, as it is from reset.
 */
#include "enki_private.h"

#if _XTAL_FREQ != 4000000
#error "Enki's library counts microseconds by instruction cycles, so it needs a 4 MHz crystal."
#endif

#define SERVO_FRAME 20000
/* A pause between one servo's pulse and the next one's. */
#define SERVO_GAP 50

volatile unsigned char enki_tone_port, enki_tone_mask, enki_tone_overflows, enki_tone_left;
volatile unsigned char enki_tone_reload, enki_tone_last_reload;
static volatile unsigned char tone_add;

#ifdef ENKI_HAS_TIMER1
volatile unsigned int enki_timer1_overflows;
#endif

#ifdef ENKI_HAS_USART
/* The line the interrupt routine receives into: a pointer, so its buffer is in serial_line.c, and only programs that
 * read lines have it. */
volatile __data char *enki_serial_typing;
volatile unsigned char enki_serial_length, enki_serial_at;
volatile bool enki_serial_ended;
static volatile unsigned char received;
#endif

#ifdef ENKI_HAS_CCP
volatile unsigned char enki_servo_ports[SERVOS], enki_servo_masks[SERVOS];
volatile unsigned char enki_servo_widths_high[SERVOS], enki_servo_widths_low[SERVOS];
volatile unsigned char enki_servo_count;
/*
 * Each CCP2 interrupt makes one edge, worked out by the interrupt before so it's the first thing done: every edge then
 * comes the same time after its compare, and pulses come out exactly as long as asked. The steps go: servo 0's pulse
 * starts, it ends, servo 1's starts, …, and a step with no edge waits out the 20 ms frame.
 */
static volatile unsigned char edge_port, edge_mask, edge_high;
volatile unsigned char enki_servo_step;
static volatile unsigned int servo_used;
#endif

#ifdef __SDCC_pic16
void enki_isr(void) __interrupt(1) {
#else
void enki_isr(void) __interrupt {
#endif
#ifdef ENKI_HAS_CCP
  unsigned int wait;
  unsigned char servo;
  // Servos first, so other interrupts delay their edges as little as they can.
  if (CCP2IF && CCP2IE) {
    CCP2IF = 0;
    if (edge_port) {
      if (edge_high) PORT(edge_port) |= edge_mask;
      else PORT(edge_port) &= ~edge_mask;
    }
    servo = enki_servo_step >> 1;
    if (enki_servo_step == enki_servo_count << 1) {
      // The frame's end: servo 0's pulse starts after a gap.
      enki_servo_step = 0;
      servo_used = 0;
      wait = SERVO_GAP;
    } else if (!(enki_servo_step & 1)) {
      // This servo's pulse has started: it ends after its width.
      enki_servo_step++;
      wait = (enki_servo_widths_high[servo] << 8) | enki_servo_widths_low[servo];
    } else {
      // This servo's pulse has ended: the next one starts after a gap, or the frame waits out its 20 ms.
      enki_servo_step++;
      wait = servo + 1 < enki_servo_count ? SERVO_GAP : SERVO_FRAME - servo_used;
    }
    servo_used += wait;
    // The edge at the next interrupt.
    servo = enki_servo_step >> 1;
    if (enki_servo_step == enki_servo_count << 1) {
      edge_port = 0;
    } else {
      edge_port = enki_servo_ports[servo];
      edge_mask = enki_servo_masks[servo];
      edge_high = !(enki_servo_step & 1);
    }
    // The next interrupt is `wait` µs after this one was due. The high byte goes first, so the compare never sees a
    // value between the two that Timer1 is about to reach.
    wait += (CCPR2H << 8) | CCPR2L;
    CCPR2H = wait >> 8;
    CCPR2L = wait;
  }
#endif
#ifdef ENKI_HAS_TIMER1
  if (TMR1IF) {
    TMR1IF = 0;
    enki_timer1_overflows++;
  }
#endif
  if (TMR0IF && TMR0IE) {
    TMR0IF = 0;
    if (--enki_tone_left == 0) {
      enki_tone_left = enki_tone_overflows;
      PORT(enki_tone_port) ^= enki_tone_mask;
    }
    tone_add = enki_tone_left == 1 ? enki_tone_last_reload : enki_tone_reload;
    // ADDWF TMR0 keeps the counts since the overflow, so the period doesn't depend on how long this took to start.
#ifdef __SDCC_pic16
    TMR0L += tone_add;
#else
    __asm
      BANKSEL _tone_add
      MOVF    _tone_add, W
      BANKSEL TMR0
      ADDWF   TMR0, F
    __endasm;
#endif
  }
#ifdef ENKI_HAS_USART
  // A line from the serial monitor (see serial_line.c), last, as it can wait a byte's time. Reading RCREG clears RCIF.
  if (RCIF && RCIE) {
    received = RCREG;
    // A byte that found the buffer full stopped the receiver; clearing CREN starts it again (section 10.2.2).
    if (OERR) {
      CREN = 0;
      CREN = 1;
    }
    enki_serial_at = enki_timer1_overflows;
    if (enki_serial_ended) {
      // The program hasn't read the last line yet, so this one is lost.
    } else if (received == '\n' || received == '\r') {
      // With both, the second ends an empty line, which isn't one.
      if (enki_serial_length) enki_serial_ended = true;
    } else if (enki_serial_length < SERIAL_LINE) {
      enki_serial_typing[enki_serial_length] = received;
      enki_serial_length++;
    }
  }
#endif
}

void enki_start(void) {
#ifdef ENKI_HAS_TIMER1
  T1CON = 0x01;  // Timer1 on: instruction cycles, 1:1
  TMR1IE = 1;
  PEIE = 1;
#endif
  GIE = 1;
}
