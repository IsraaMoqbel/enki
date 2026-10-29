// C programs for the PIC16F877A that drive each of the Phase 1 parts, for server.test.ts. Each mirrors an Arduino
// example (src/examples/examples.ts) and does what it does, the way a student would write it for SDCC.
import type { PartConfig } from '../src/parts/types.ts';

interface PicProgram {
  source: string;
  parts: PartConfig[];
}

const CONFIG = `#include <pic16f877a.h>
#include <delay.h>

__code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF & _PWRTE_ON & _BOREN_OFF & _LVP_OFF;
`;

/**
 * The starter project: the knob on AN0 dims the LED on RC2 (CCP1's PWM), and holding the button on RB0 plays 440 Hz
 * on the buzzer on RC1 (CCP2's PWM). Both PWMs run at Timer2's 440 Hz: PR2 = 141 with a 1:16 prescaler.
 */
export const PIC_STARTER_PROJECT: PicProgram = {
  source: `${CONFIG}
void main(void) {
  unsigned int knob, duty;
  nRBPU = 0;           // PORTB's pull-ups, for the button
  TRISC1 = 0;
  TRISC2 = 0;
  PR2 = 141;
  T2CON = 0x06;        // Timer2 on, prescaler 1:16
  CCP1CON = 0x0C;      // PWM
  CCP2CON = 0x0C;
  ADCON1 = 0x8E;       // right justified, AN0 analog
  ADCON0 = 0x41;       // FOSC/8, AN0, A/D on
  while (1) {
    GO_DONE = 1;
    while (GO_DONE);
    knob = (ADRESH << 8) | ADRESL;
    // A full period is (PR2 + 1) × 4 = 568 steps of the duty cycle.
    duty = (unsigned long)knob * 568 / 1023;
    CCPR1L = duty >> 2;
    CCP1CON = 0x0C | ((duty & 3) << 4);
    CCPR2L = RB0 ? 0 : 71;  // the button reads 0 while pressed: half of 568 / 4
  }
}
`,
  parts: [
    { id: 'led', kind: 'led', name: 'led1', pins: { pin: 'RC2' } },
    { id: 'button', kind: 'button', name: 'button1', pins: { pin: 'RB0' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'RA0' }, value: 0 },
    { id: 'buzzer', kind: 'buzzer', name: 'buzzer1', pins: { pin: 'RC1' } },
  ],
};

/** I2C through the MSSP module, and an LCD on a PCF8574 backpack at 0x27, as LiquidCrystal_I2C drives it. */
const LCD = `
#define LCD_ADDRESS 0x27
#define BACKLIGHT 0x08
#define ENABLE 0x04
#define RS 0x01

static void i2c_wait(void) {
  while ((SSPCON2 & 0x1F) || R_nW);
}

/** Writes one byte to the backpack's outputs: a whole I2C transfer. */
static void expander(unsigned char value) {
  i2c_wait();
  SEN = 1;
  i2c_wait();
  SSPBUF = LCD_ADDRESS << 1;
  i2c_wait();
  SSPBUF = value | BACKLIGHT;
  i2c_wait();
  PEN = 1;
}

/** Sends the high four bits of value to D4–D7, latched by a pulse on E. */
static void nibble(unsigned char value) {
  expander(value | ENABLE);
  expander(value & ~ENABLE);
}

static void lcd_send(unsigned char value, unsigned char mode) {
  nibble((value & 0xF0) | mode);
  nibble((value << 4) | mode);
}

static void lcd_init(void) {
  SSPCON = 0x28;  // I2C master
  SSPADD = 9;     // 100 kHz at 4 MHz
  delay_ms(50);
  nibble(0x30);
  delay_ms(5);
  nibble(0x30);
  delay_us(150);
  nibble(0x30);
  nibble(0x20);       // 4-bit mode
  lcd_send(0x28, 0);  // two lines
  lcd_send(0x0C, 0);  // display on
  lcd_send(0x01, 0);  // clear
  delay_ms(2);
  lcd_send(0x06, 0);  // left to right
}

static void lcd_print(const char *text) {
  while (*text) lcd_send(*text++, RS);
}

static void lcd_number(unsigned int number) {
  char digits[5];
  unsigned char count = 0;
  do {
    digits[count++] = '0' + number % 10;
    number /= 10;
  } while (number);
  while (count) lcd_send(digits[--count], RS);
}
`;

/**
 * The distance meter: the ultrasonic sensor (TRIG on RB4, ECHO on RB5) measures with Timer1, which counts
 * microseconds at 4 MHz; the LCD shows the distance, and the servo on RB3 turns further the closer something is.
 */
export const PIC_DISTANCE_METER: PicProgram = {
  source: `${CONFIG}${LCD}
static unsigned int distance_cm(void) {
  RB4 = 1;
  delay_us(10);
  RB4 = 0;
  while (!RB5);
  TMR1H = 0;
  TMR1L = 0;
  TMR1ON = 1;
  while (RB5);
  TMR1ON = 0;
  return ((TMR1H << 8) | TMR1L) / 58;  // 58 µs per centimetre
}

/** One pulse to the servo: 544 µs is 0°, 2400 µs is 180°, as in Arduino's Servo library. */
static void servo_pulse(unsigned char angle) {
  unsigned int micros = 544 + (unsigned long)angle * 1856 / 180;
  RB3 = 1;
  delay_us(micros);
  RB3 = 0;
}

void main(void) {
  unsigned int cm;
  unsigned char angle;
  TRISB3 = 0;
  TRISB4 = 0;
  lcd_init();
  lcd_print("Distance:");
  while (1) {
    cm = distance_cm();
    if (cm > 200) cm = 200;
    lcd_send(0xC0, 0);  // the second line
    lcd_number(cm);
    lcd_print(" cm    ");
    // In a variable of its own: SDCC 4.5.0 crashes on this expression as an argument.
    angle = (200 - cm) * 9 / 10;
    servo_pulse(angle);
    delay_ms(20);
  }
}
`,
  parts: [
    { id: 'sensor', kind: 'ultrasonic', name: 'sensor', pins: { trig: 'RB4', echo: 'RB5' }, value: 120 },
    { id: 'servo', kind: 'servo', name: 'pointer', pins: { signal: 'RB3' } },
    { id: 'lcd', kind: 'lcd', name: 'lcd', pins: {}, variant: '0x27' },
  ],
};

/** The counter: 0 to 9 on a common-cathode seven-segment display on RD0–RD6, one digit a second. */
export const PIC_COUNTER: PicProgram = {
  source: `${CONFIG}
// Segments A–G of each digit, A in bit 0.
static __code const unsigned char DIGITS[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F};

void main(void) {
  unsigned char digit = 0;
  TRISD = 0;
  while (1) {
    PORTD = DIGITS[digit];
    delay_ms(1000);
    digit = digit == 9 ? 0 : digit + 1;
  }
}
`,
  parts: [
    {
      id: 'display',
      kind: 'sevenSegment',
      name: 'digit',
      pins: { a: 'RD0', b: 'RD1', c: 'RD2', d: 'RD3', e: 'RD4', f: 'RD5', g: 'RD6', dp: 'RD7' },
      variant: 'cathode',
    },
  ],
};
