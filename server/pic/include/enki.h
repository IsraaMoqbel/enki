/*
 * Enki's library for PIC programs: what Arduino's core and libraries do for the parts, written for the PIC16F877A,
 * PIC16F84A and PIC18F4550 on a 4 MHz crystal. Code made from flowcharts uses it; your own programs can too. The
 * PIC16F84A has only Timer0, so it has delay, tones, seven-segment displays, random and the EEPROM, but not the
 * functions that need more.
 *
 * enki_start() must run first. It starts Timer1 counting microseconds and turns interrupts on; the library's
 * interrupt routine is the program's, so a program that includes enki.h can't have one of its own. Timers in use:
 * Timer1 (micros, millis, delay, distances), CCP2 (servo pulses, timed on Timer1), Timer0 (tones) and Timer2
 * (brightness, by PWM on CCP1 and CCP2). The serial port is polled, without interrupts.
 */
#ifndef ENKI_H
#define ENKI_H

#include <stdbool.h>
#if defined(__SDCC_PIC16F84A)
#include <pic16f84a.h>
#elif defined(__SDCC_PIC18F4550)
#include <pic18f4550.h>
#else
#include <pic16f877a.h>
#endif

#define HIGH 1
#define LOW 0

/* Pins as numbers, for the functions below: port × 8 + bit. */
#define PIN_RA0 0x00
#define PIN_RA1 0x01
#define PIN_RA2 0x02
#define PIN_RA3 0x03
#define PIN_RA4 0x04
#define PIN_RA5 0x05
#define PIN_RB0 0x08
#define PIN_RB1 0x09
#define PIN_RB2 0x0A
#define PIN_RB3 0x0B
#define PIN_RB4 0x0C
#define PIN_RB5 0x0D
#define PIN_RB6 0x0E
#define PIN_RB7 0x0F
#define PIN_RC0 0x10
#define PIN_RC1 0x11
#define PIN_RC2 0x12
#define PIN_RC3 0x13
#define PIN_RC4 0x14
#define PIN_RC5 0x15
#define PIN_RC6 0x16
#define PIN_RC7 0x17
#define PIN_RD0 0x18
#define PIN_RD1 0x19
#define PIN_RD2 0x1A
#define PIN_RD3 0x1B
#define PIN_RD4 0x1C
#define PIN_RD5 0x1D
#define PIN_RD6 0x1E
#define PIN_RD7 0x1F
#define PIN_RE0 0x20
#define PIN_RE1 0x21
#define PIN_RE2 0x22

/* Starts Timer1 and interrupts. */
void enki_start(void);

/* Microseconds and milliseconds since enki_start(). Both start again from 0 after about 71 minutes. */
unsigned long micros(void);
unsigned long millis(void);
/* Waits `ms` milliseconds, by Timer1, so interrupts don't make it longer. */
void delay(unsigned long ms);

/*
 * As in Arduino, where most of these are macros too: an argument can be worked out twice, so random() and readings
 * are best stored in a variable first. (SDCC can't pass map's five longs to a function on this chip.)
 */
#define map(value, from_low, from_high, to_low, to_high) \
  (((long)(value) - (from_low)) * ((long)(to_high) - (to_low)) / ((long)(from_high) - (from_low)) + (to_low))
#define constrain(value, low, high) ((value) < (low) ? (low) : (value) > (high) ? (high) : (value))
#define min(a, b) ((a) < (b) ? (a) : (b))
#define max(a, b) ((a) > (b) ? (a) : (b))
#define abs(value) ((value) < 0 ? -(value) : (value))
/* From low up to high − 1. */
long random(long low, long high);

/* Reads A/D channel 0 to 7 (AN0–AN7), or 0 to 12 on the PIC18F4550: 0 to 1023. ADCON1 must make the channel analog
 * (on the PIC16F877A, right justified too). */
unsigned int analog_read(unsigned char channel);
/* A light sensor module's light level from its AO on `channel`: 1023 less what analog_read gives, so 0 to 1023,
 * higher in brighter light. */
unsigned int light_level(unsigned char channel);
/* PWM at 1 kHz on PIN_RC2 (CCP1) or PIN_RC1 (CCP2): 0 is off, 255 always on. */
void analog_write(unsigned char pin, unsigned char value);

/* Plays a square wave of `frequency` Hz on any pin until no_tone; one tone at a time. Calling it again with the same
 * frequency carries on without restarting the note. */
void tone(unsigned char pin, unsigned int frequency);
void no_tone(unsigned char pin);

/* Up to 4 servos, on any pins. servo_write turns one to 0–180°: pulses of 544–2400 µs every 20 ms. */
void servo_attach(unsigned char pin);
void servo_write(unsigned char pin, int angle);

/* An HC-SR04 ultrasonic sensor's distance in cm, or 0 when no echo comes back within 30 ms. */
long read_distance_cm(unsigned char trig, unsigned char echo);

/* Shows 0 to 9 on a seven-segment display; any other number blanks it. pins are segments A to G and the decimal
 * point. */
void show_digit(const unsigned char *pins, int digit, bool common_anode);

/*
 * An LED matrix of 1 to 4 8×8 modules in a row, each on a MAX7219, whose DOUT feeds the next one's DIN, sent each
 * register a bit at a time. pins are DIN, CLK and CS; modules is how many; rows holds the dots each row of each module
 * shows (8 bytes a module, the top bit the left dot), as the chips can only be sent whole rows. Module 0 is the one
 * wired to the pins, on the left. matrix_send sends one module a register and the others a no-op, or with module
 * MATRIX_ALL sends it to them all. matrix_start sets them up (all 8 rows, half brightness, cleared). Rows are 0 to 7
 * from the top; matrix_dot's columns go from 0 on the left along the modules, 8 to each.
 */
#define MATRIX_ALL 255
void matrix_send(const unsigned char *pins, unsigned char modules, unsigned char module, unsigned char address,
                 unsigned char value);
void matrix_start(const unsigned char *pins, unsigned char modules, unsigned char *rows);
void matrix_row(const unsigned char *pins, unsigned char modules, unsigned char *rows, unsigned char module,
                unsigned char row, unsigned char dots);
void matrix_dot(const unsigned char *pins, unsigned char modules, unsigned char *rows, unsigned char row,
                unsigned char column, bool lit);
void matrix_clear(const unsigned char *pins, unsigned char modules, unsigned char *rows);

/*
 * The data EEPROM, which keeps its bytes while the chip has no power: 256 of them, or 64 on the PIC16F84A, from address
 * 0. A byte never written reads 255. eeprom_write starts a write, which takes 4 ms (8 on the PIC16F877A) while the
 * program goes on; both wait for a write under way to end first. Enki keeps the EEPROM with the project in the browser,
 * so a program run again, even after the page reloads, starts with what it wrote.
 */
unsigned char eeprom_read(unsigned char address);
void eeprom_write(unsigned char address, unsigned char value);

/*
 * A 16×2 LCD, either on an I2C backpack (PCF8574) at `address`, through the MSSP module on RC3 (SCL) and RC4 (SDA), or
 * on the PIC18F4550, RB1 (SCL) and RB0 (SDA); or wired to 6 pins, in 4-bit mode, with LCD_PINS as its address. One LCD
 * can be wired to pins. Its pins must be digital: on a chip with an A/D, set ADCON1 first.
 */
#define LCD_PINS 0
void lcd_init(unsigned char address);
void lcd_init_pins(unsigned char rs, unsigned char e, unsigned char d4, unsigned char d5, unsigned char d6,
                   unsigned char d7);
void lcd_clear(unsigned char address);
void lcd_set_cursor(unsigned char address, unsigned char column, unsigned char row);
void lcd_print_text(unsigned char address, const char *text);
void lcd_print_number(unsigned char address, long number);
/* Prints with two decimals, as Arduino does, up to about 42 million. */
void lcd_print_decimal(unsigned char address, float number);

/*
 * The serial port (USART) on RC6 (TX) and RC7 (RX), as Arduino's Serial: 8 data bits, no parity. 1200 to 19200 baud
 * come within 0.2% on the 4 MHz crystal. Enki's serial monitor shows what the program prints, and sends what you type
 * with a newline at the end; serial_read gives the next byte received, or -1 when there's none.
 *
 * From the program's first serial_available, serial_read or serial_read_line, the interrupt routine keeps the bytes
 * that come until the program reads them, up to SERIAL_BUFFER - 1 of them, as Arduino's Serial keeps 63: a byte that
 * comes while they're all waiting is lost. Before that, the USART holds two, and loses the rest.
 */
#ifdef __SDCC_pic16
#define SERIAL_BUFFER 64
#else
/* A PIC16 has little RAM. */
#define SERIAL_BUFFER 32
#endif
void serial_begin(unsigned long baud);
void serial_write(unsigned char byte);
void serial_print_text(const char *text);
void serial_print_number(long number);
/* Prints with two decimals, as Arduino does, up to about 42 million. */
void serial_print_decimal(float number);
/* Ends the line with \r\n, as Arduino's println does. */
void serial_new_line(void);
bool serial_available(void);
int serial_read(void);

/*
 * Lines typed in the serial monitor, as flowcharts read typed. serial_read_line() puts the line that has come since
 * it was last called in serial_line, up to SERIAL_LINE characters, and gives true; with no new line, serial_line is ""
 * and it gives false. A line ends with a newline or carriage return, or about 100 ms after its last character, for a
 * monitor that sends no line ending. Lines wait with the rest of what the serial port keeps, so lines typed while the
 * program is busy come one at a time after. serial_line_is compares the line with text.
 *
 * serial_line_number and serial_line_decimal give the number the line starts with, after any spaces, as Arduino's
 * toInt() and toFloat() do, or 0 if it doesn't start with one: "42", " -7 apples" and "2.5" as 42, -7 and 2 or 2.5. A
 * decimal keeps 6 places after the point, and isn't read with an exponent ("1e3" is 1).
 */
#define SERIAL_LINE 16
extern char serial_line[SERIAL_LINE + 1];
bool serial_read_line(void);
bool serial_line_is(const char *text);
long serial_line_number(void);
float serial_line_decimal(void);

#endif
