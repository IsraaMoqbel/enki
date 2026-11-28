/* What Enki's library files (server/pic/lib) share with each other. Not for programs. */
#ifndef ENKI_PRIVATE_H
#define ENKI_PRIVATE_H

#include <enki.h>

/*
 * A pin's port register, the latch its output is written to, and its TRIS register, by address, reached through an
 * FSR. A PIC16 writes outputs to the port itself. A PIC18 writes them to LATx, as writing PORTx reads the pins first;
 * its registers are all at 0xF00 and up, so each is kept as the low byte of its address.
 */
#ifdef __SDCC_pic16
#define PORT_ADDRESS(pin) (0x80 + ((pin) >> 3))
#define LAT_ADDRESS(pin) (0x89 + ((pin) >> 3))
#define TRIS_ADDRESS(pin) (0x92 + ((pin) >> 3))
#define PORT(address) (*(volatile __data unsigned char *)(0xF00 | (address)))
#else
#define PORT_ADDRESS(pin) (0x05 + ((pin) >> 3))
#define LAT_ADDRESS(pin) PORT_ADDRESS(pin)
#define TRIS_ADDRESS(pin) (0x85 + ((pin) >> 3))
#define PORT(address) (*(volatile __data unsigned char *)(address))
#endif

/* pins.c */
unsigned char enki_mask(unsigned char pin);
void enki_pin_output(unsigned char pin);
void enki_pin_input(unsigned char pin);
void enki_pin_write(unsigned char pin, bool high);
bool enki_pin_read(unsigned char pin);

/* isr.c: what the interrupt routine works with. Timer1 counts microseconds and its overflows count the rest; Timer0
 * overflows every so many µs for a tone, and every tone_overflows of them the pin flips; CCP2 interrupts at the start
 * and end of each servo pulse, in turn. The servo tables are bytes only: the interrupt routine indexes them, and indexing
 * anything wider calls a multiply routine, which the program might be in the middle of. */
#define SERVOS 4
extern volatile unsigned int enki_timer1_overflows;
extern volatile unsigned char enki_tone_port, enki_tone_mask, enki_tone_overflows, enki_tone_left;
/* What to add to TMR0 for most overflows of a half period, and for its last one, which takes the remainder. */
extern volatile unsigned char enki_tone_reload, enki_tone_last_reload;
extern volatile unsigned char enki_servo_ports[SERVOS], enki_servo_masks[SERVOS];
extern volatile unsigned char enki_servo_widths_high[SERVOS], enki_servo_widths_low[SERVOS];
extern volatile unsigned char enki_servo_count;
/* Where the interrupt routine is in a frame: 2 × servo for a pulse's start, + 1 for its end, 2 × count for the frame's
 * end. */
extern volatile unsigned char enki_servo_step;

/* isr.c: what comes from the serial monitor. Once the program first reads (enki_serial_listen, in serial_read.c), the
 * interrupt routine puts each byte received in the ring at enki_serial_buffer, which is enki_serial_kept, at
 * enki_serial_head, unless the ring is full; the program takes them from enki_serial_tail. enki_serial_at is the low
 * byte of Timer1's overflow count when the last byte came. */
#define SERIAL_NEXT(at) (((at) + 1) & (SERIAL_BUFFER - 1))
extern volatile __data unsigned char *enki_serial_buffer;
extern volatile unsigned char enki_serial_head, enki_serial_tail, enki_serial_at;

/* serial_read.c */
extern volatile unsigned char enki_serial_kept[SERIAL_BUFFER];
void enki_serial_listen(void);

/* Timer1's count, read so a carry from TMR1L to TMR1H in between doesn't spoil it. */
unsigned int enki_timer1(void);

/* hundredths.c: a number from 0 to about 42 million × 100, rounded to a whole number (a half up, where Arduino's
 * float arithmetic can round it down), for printing it with two decimals. */
unsigned long enki_hundredths(float number);

/* serial_digits.c: prints a number's digits, with a point before the last `decimals` of them: 1234 with 2 is 12.34,
 * and 5 is 0.05. */
void enki_serial_digits(unsigned long value, unsigned char decimals);

/* Whether a float variable is below 0, from its bytes: its sign bit set, and it isn't -0, which Arduino prints as 0.
 * Comparing floats calls one more of SDCC's routines, with 17 bytes of RAM of its own. */
#define ENKI_BYTE(number, n) (((unsigned char *)&(number))[n])
#define ENKI_BELOW_ZERO(number) \
  ((ENKI_BYTE(number, 3) & 0x80) && ((ENKI_BYTE(number, 3) & 0x7f) | ENKI_BYTE(number, 2) | ENKI_BYTE(number, 1) | ENKI_BYTE(number, 0)))

/* lcd.c, lcd_i2c.c and lcd_pins.c. A nibble's high four bits go to D4–D7, and bit 0 (LCD_DATA) to RS. */
void enki_lcd_send(unsigned char address, unsigned char value, unsigned char mode);
void enki_lcd_start(unsigned char address);
void enki_lcd_i2c_nibble(unsigned char address, unsigned char value);
void enki_lcd_pins_nibble(unsigned char value);
#define LCD_DATA 0x01

#endif
