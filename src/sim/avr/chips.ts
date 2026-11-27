import {
  ADCMuxInputType,
  ADCReference,
  INT0,
  PCINT0,
  PCINT1,
  PCINT2,
  adcConfig,
  portAConfig,
  portBConfig,
  portCConfig,
  portDConfig,
  portEConfig,
  portFConfig,
  portGConfig,
  portHConfig,
  portJConfig,
  portKConfig,
  portLConfig,
  spiConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  twiConfig,
  usart0Config,
  attinyTimer1Config,
  type ADCConfig,
  type ADCMuxConfiguration,
  type ATtinyTimer1Config,
  type AVRExternalInterrupt,
  type AVRPortConfig,
  type AVRTimerConfig,
  type SPIConfig,
  type TWIConfig,
} from 'avr8js';

import type { InputBuffer } from '../inputs';
import type { AvrComparatorConfig } from './comparator';
import type { AvrEepromConfig } from './eeprom';
import type { PllConfig } from './pll';
import type { Timer4Config } from './timer4';
import type { UsbConfig } from './usb';
import type { UsiConfig } from './usi';

// avr8js doesn't export the type of its USART configurations.
type USARTConfig = typeof usart0Config;

/**
 * A USART whose registers start at `UCSRA`, as UCSRnA, UCSRnB, UCSRnC, then UBRRnL, UBRRnH and UDRn after a gap, with
 * its interrupts at vectors `rxVector` (receive), the next (data register empty) and the one after (transmit).
 */
function usart(UCSRA: number, rxVector: number): USARTConfig {
  return {
    UCSRA,
    UCSRB: UCSRA + 1,
    UCSRC: UCSRA + 2,
    UBRRL: UCSRA + 4,
    UBRRH: UCSRA + 5,
    UDR: UCSRA + 6,
    rxCompleteInterrupt: vector(rxVector),
    dataRegisterEmptyInterrupt: vector(rxVector + 1),
    txCompleteInterrupt: vector(rxVector + 2),
  };
}

/** The parts of an AVR chip that the simulator needs to know about. */
export interface AvrChip {
  flashBytes: number;
  /** Where its I/O pins' Schmitt trigger inputs switch at 5 V: the DC characteristics' VIH min and VIL max. */
  inputs: InputBuffer;
  /** Data memory above the first 256 bytes (registers and I/O), as avr8js counts it: RAMEND + 1 - 0x100. */
  sramBytes: number;
  /** Ports by letter. */
  ports: Record<string, AVRPortConfig>;
  timers: AVRTimerConfig[];
  /** The ATtiny25/45/85's own Timer1, which works differently from the ATmega timers. */
  attinyTimer1?: ATtinyTimer1Config;
  /** The ATmega32U4's 10-bit high-speed Timer4 (see timer4.ts). */
  timer4?: Timer4Config;
  adc: ADCConfig;
  /** ADCSRB's bit for MUX5, where it isn't the one avr8js knows (bit 3, the ATmega2560's). */
  adcMux5Bit?: number;
  /** The I2C controller ("two-wire interface"), on chips that have one. */
  twi?: TWIConfig;
  /**
   * The SPI controller, on chips that have one, and the bits of its pins on port B (`spiPins`), which it drives as a
   * controller: SCK and MOSI, with MISO read.
   */
  spi?: SPIConfig;
  spiPins?: { sck: number; mosi: number; miso: number };
  /** The ATtiny85's Universal Serial Interface, which works I2C or SPI a bit at a time (see usi.ts), on port B. */
  usi?: UsiConfig;
  /**
   * The serial ports (USARTs), by the number in their names, which Arduino's core gives them too: USART0 is Serial
   * and USART1 is Serial1. On a chip with USB, Serial is the USB port.
   */
  usarts?: Record<number, USARTConfig>;
  /** Each USART's pins, by its number: TXD and RXD's bits on `port`, which the USART takes while it's on. */
  usartPins?: Record<number, { port: string; tx: number; rx: number }>;
  /** The PLL that clocks USB, on chips with USB (see pll.ts). */
  pll?: PllConfig;
  /** The USB controller, whose serial port (CDC) is Arduino's Serial on chips that have it (see usb.ts). */
  usb?: UsbConfig;
  /** Data addresses of GPIOR0, GPIOR1 and GPIOR2, which the flowchart debugger uses (see avrBoard.ts). */
  gpior: [number, number, number];
  /** The data EEPROM (see eeprom.ts). */
  eeprom: AvrEepromConfig;
  /** The analog comparator (see comparator.ts), on chips Enki has one for: all but the ATmega32U4. */
  comparator?: AvrComparatorConfig;
  /**
   * On chips without a USART, the pins of the Serial that ATTinyCore does in software (TinySoftwareSerial): TX and RX
   * on `port`, AIN0 and AIN1, as RX uses the comparator (see softwareSerial.ts).
   */
  softwareSerial?: { port: string; tx: number; rx: number };
}

/**
 * The ATmegas' analog comparator: ACSR at I/O address 0x30, and the A/D's registers at the ATmega328P's addresses;
 * AIN0 and AIN1 at `ain0` and `ain1`, and its interrupt at `interrupt`.
 */
function atmegaComparator(
  interrupt: number,
  ain0: AvrComparatorConfig['ain0'],
  ain1: AvrComparatorConfig['ain1'],
  mux5Bit?: number,
): AvrComparatorConfig {
  return { ACSR: 0x50, ADCSRA: 0x7a, ADCSRB: 0x7b, ADMUX: 0x7c, muxMask: 0x07, mux5Bit, interrupt, ain0, ain1 };
}

/** The ATmegas' EEPROM registers, from EECR at I/O address 0x1F. */
/**
 * VIH min 0.6 VCC and VIL max 0.3 VCC (2.4–5.5 V), on every I/O pin but XTAL1 and RESET: the ATmega328P's Table 30-1
 * (DS40002061B), the ATmega2560's section 31.1 (2549Q) and the ATtiny85's Table 21-1 (2586Q).
 */
const AVR_INPUTS: InputBuffer = { rising: 3, falling: 1.5 };

const ATMEGA_EEPROM_REGISTERS = { EECR: 0x3f, EEDR: 0x40, EEARL: 0x41, EEARH: 0x42 };

/** avr8js's built-in configurations are for the ATmega328P. */
export const ATMEGA328P: AvrChip = {
  flashBytes: 0x8000,
  inputs: AVR_INPUTS,
  sramBytes: 0x800,
  ports: { B: portBConfig, C: portCConfig, D: portDConfig },
  timers: [timer0Config, timer1Config, timer2Config],
  adc: adcConfig,
  twi: twiConfig,
  spi: spiConfig,
  // SCK, MOSI and MISO are PB5, PB3 and PB4: the Uno's pins 13, 11 and 12.
  spiPins: { sck: 5, mosi: 3, miso: 4 },
  usarts: { 0: usart0Config },
  usartPins: { 0: { port: 'D', tx: 1, rx: 0 } },
  gpior: [0x3e, 0x4a, 0x4b],
  // EE READY is vector 22, two words each.
  eeprom: { bytes: 1024, ...ATMEGA_EEPROM_REGISTERS, readyInterrupt: 22 * 2 },
  // ANALOG COMP is vector 23. AIN0 and AIN1 are PD6 and PD7, the Uno's pins 6 and 7.
  comparator: atmegaComparator(23 * 2, { port: 'D', bit: 6 }, { port: 'D', bit: 7 }),
};

// ATtiny85 values come from avr-libc's iotnx5.h and the datasheet. Its I/O registers sit at I/O address + 0x20 in
// data memory, and with only 8 KB of flash each interrupt vector is one word, so avr8js's interrupt address is
// simply the vector number.
const GIMSK = 0x5b;
const GIFR = 0x5a;

export const ATTINY85: AvrChip = {
  flashBytes: 0x2000,
  inputs: AVR_INPUTS,
  sramBytes: 0x160,
  ports: {
    B: {
      PIN: 0x36,
      DDR: 0x37,
      PORT: 0x38,
      // INT0 is on PB2: sense bits in MCUCR, enable and flag bit 6 of GIMSK and GIFR.
      externalInterrupts: [null, null, { EICR: 0x55, EIMSK: GIMSK, EIFR: GIFR, iscOffset: 0, index: 6, interrupt: 1 }],
      pinChange: { PCIE: 5, PCICR: GIMSK, PCIFR: GIFR, PCMSK: 0x35, pinChangeInterrupt: 2, mask: 0x3f, offset: 0 },
    },
  },
  timers: [
    {
      ...timer0Config,
      TCCRA: 0x4a,
      TCCRB: 0x53,
      TCNT: 0x52,
      OCRA: 0x49,
      OCRB: 0x48,
      TIMSK: 0x59,
      TIFR: 0x58,
      // Timer 0's bits in TIMSK and TIFR, which it shares with timer 1.
      TOV: 1 << 1,
      OCFB: 1 << 3,
      OCFA: 1 << 4,
      TOIE: 1 << 1,
      OCIEB: 1 << 3,
      OCIEA: 1 << 4,
      ovfInterrupt: 5,
      compAInterrupt: 10,
      compBInterrupt: 11,
      compPortA: 0x38,
      compPinA: 0,
      compPortB: 0x38,
      compPinB: 1,
      externalClockPort: 0x38,
      externalClockPin: 2,
    },
  ],
  attinyTimer1: attinyTimer1Config,
  adc: {
    ...adcConfig,
    ADMUX: 0x27,
    ADCSRA: 0x26,
    ADCSRB: 0x23,
    ADCL: 0x24,
    ADCH: 0x25,
    DIDR0: 0x34,
    adcInterrupt: 8,
    numChannels: 4,
    // ADMUX bit 4 is REFS2 on this chip, so only the low 4 bits pick the input.
    muxInputMask: 0x0f,
    muxChannels: {
      0: { type: ADCMuxInputType.SingleEnded, channel: 0 },
      1: { type: ADCMuxInputType.SingleEnded, channel: 1 },
      2: { type: ADCMuxInputType.SingleEnded, channel: 2 },
      3: { type: ADCMuxInputType.SingleEnded, channel: 3 },
      0x0c: { type: ADCMuxInputType.Constant, voltage: 1.1 },
      0x0d: { type: ADCMuxInputType.Constant, voltage: 0 },
    },
    // REFS1:REFS0 = 00 is VCC on this chip (AVCC on the ATmega).
    adcReferences: [ADCReference.AVCC, ADCReference.AREF, ADCReference.Internal1V1, ADCReference.Internal2V56],
  },
  // DI (SDA) is PB0, DO PB1 and USCK (SCL) PB2.
  usi: {
    USICR: 0x2d,
    USISR: 0x2e,
    USIDR: 0x2f,
    USIBR: 0x30,
    startInterrupt: 13,
    overflowInterrupt: 14,
    PIN: 0x36,
    pins: { input: 0, output: 1, clock: 2 },
  },
  gpior: [0x31, 0x32, 0x33],
  // EECR is at I/O address 0x1C; EE READY is vector 6.
  eeprom: { bytes: 512, EECR: 0x3c, EEDR: 0x3d, EEARL: 0x3e, EEARH: 0x3f, readyInterrupt: 6 },
  // ACSR is at I/O address 0x08; ANA_COMP is vector 7. AIN0 and AIN1 are PB0 and PB1, and ADMUX's MUX1:0 pick ADC0–3.
  comparator: {
    ACSR: 0x28,
    ADCSRA: 0x26,
    ADCSRB: 0x23,
    ADMUX: 0x27,
    muxMask: 0x03,
    interrupt: 7,
    ain0: { port: 'B', bit: 0 },
    ain1: { port: 'B', bit: 1 },
  },
  softwareSerial: { port: 'B', tx: 0, rx: 1 },
};

// ATmega2560 values come from avr-libc's iomxx0_1.h and the datasheet.
// avr8js takes interrupt addresses in words: vector number × 2.
const vector = (number: number) => number * 2;

const EICRA = 0x69;
const EICRB = 0x6a;

/** INT0–INT7. INT0–INT3 are on PD0–PD3 and INT4–INT7 on PE4–PE7. */
const megaInterrupts = [0, 1, 2, 3, 4, 5, 6, 7].map(
  (index): AVRExternalInterrupt => ({
    ...INT0,
    EICR: index < 4 ? EICRA : EICRB,
    iscOffset: (index % 4) * 2,
    index,
    interrupt: vector(1 + index),
  }),
);

/** Timers 1, 3, 4 and 5: registers follow TCCRnA, vectors follow the capture vector, and compare outputs A–C are adjacent pins. */
function timer16(
  TCCRA: number,
  captureVector: number,
  registers: { TIMSK: number; TIFR: number },
  compare: { port: AVRPortConfig; firstPin: number },
  clock: { port: AVRPortConfig; pin: number },
): AVRTimerConfig {
  return {
    ...timer1Config,
    ...registers,
    TCCRA,
    TCCRB: TCCRA + 1,
    TCCRC: TCCRA + 2,
    TCNT: TCCRA + 4,
    ICR: TCCRA + 6,
    OCRA: TCCRA + 8,
    OCRB: TCCRA + 10,
    OCRC: TCCRA + 12,
    captureInterrupt: vector(captureVector),
    compAInterrupt: vector(captureVector + 1),
    compBInterrupt: vector(captureVector + 2),
    compCInterrupt: vector(captureVector + 3),
    ovfInterrupt: vector(captureVector + 4),
    // Channel C is off in avr8js's defaults (the ATmega328P has none).
    OCFC: 1 << 3,
    OCIEC: 1 << 3,
    compPortA: compare.port.PORT,
    compPinA: compare.firstPin,
    compPortB: compare.port.PORT,
    compPinB: compare.firstPin + 1,
    compPortC: compare.port.PORT,
    compPinC: compare.firstPin + 2,
    externalClockPort: clock.port.PORT,
    externalClockPin: clock.pin,
  };
}

const megaAdcChannels: ADCMuxConfiguration = {
  // MUX5:0 = 011110 reads the 1.1 V bandgap and 011111 reads ground.
  0x1e: { type: ADCMuxInputType.Constant, voltage: 1.1 },
  0x1f: { type: ADCMuxInputType.Constant, voltage: 0 },
};
for (let i = 0; i < 8; i++) {
  megaAdcChannels[i] = { type: ADCMuxInputType.SingleEnded, channel: i };
  // ADC8–ADC15 are selected with MUX5 set.
  megaAdcChannels[0x20 + i] = { type: ADCMuxInputType.SingleEnded, channel: 8 + i };
}

export const ATMEGA2560: AvrChip = {
  flashBytes: 0x40000,
  inputs: AVR_INPUTS,
  sramBytes: 0x2100,
  ports: {
    A: portAConfig,
    // PCINT0–7 are on port B; PCINT8 on PE0 and PCINT9–15 on PJ0–6; PCINT16–23 on port K.
    B: { ...portBConfig, pinChange: { ...PCINT0, pinChangeInterrupt: vector(9) } },
    C: { ...portCConfig, pinChange: undefined },
    D: { ...portDConfig, pinChange: undefined, externalInterrupts: megaInterrupts.slice(0, 4) },
    E: {
      ...portEConfig,
      pinChange: { ...PCINT1, pinChangeInterrupt: vector(10), mask: 0x01 },
      externalInterrupts: [null, null, null, null, ...megaInterrupts.slice(4)],
    },
    F: portFConfig,
    G: portGConfig,
    H: portHConfig,
    J: { ...portJConfig, pinChange: { ...PCINT1, pinChangeInterrupt: vector(10), mask: 0x7f, offset: 1 } },
    K: { ...portKConfig, pinChange: { ...PCINT2, pinChangeInterrupt: vector(11) } },
    L: portLConfig,
  },
  timers: [
    {
      ...timer0Config,
      compAInterrupt: vector(21),
      compBInterrupt: vector(22),
      ovfInterrupt: vector(23),
      compPortA: portBConfig.PORT,
      compPinA: 7,
      compPortB: portGConfig.PORT,
      compPinB: 5,
      externalClockPort: portDConfig.PORT,
      externalClockPin: 7,
    },
    timer16(0x80, 16, { TIMSK: 0x6f, TIFR: 0x36 }, { port: portBConfig, firstPin: 5 }, { port: portDConfig, pin: 6 }),
    {
      ...timer2Config,
      compAInterrupt: vector(13),
      compBInterrupt: vector(14),
      ovfInterrupt: vector(15),
      compPortA: portBConfig.PORT,
      compPinA: 4,
      compPortB: portHConfig.PORT,
      compPinB: 6,
    },
    timer16(0x90, 31, { TIMSK: 0x71, TIFR: 0x38 }, { port: portEConfig, firstPin: 3 }, { port: portEConfig, pin: 6 }),
    timer16(0xa0, 41, { TIMSK: 0x72, TIFR: 0x39 }, { port: portHConfig, firstPin: 3 }, { port: portHConfig, pin: 7 }),
    timer16(0x120, 46, { TIMSK: 0x73, TIFR: 0x3a }, { port: portLConfig, firstPin: 3 }, { port: portLConfig, pin: 2 }),
  ],
  adc: {
    ...adcConfig,
    numChannels: 16,
    muxInputMask: 0x3f,
    muxChannels: megaAdcChannels,
    adcInterrupt: vector(29),
    adcReferences: [ADCReference.AREF, ADCReference.AVCC, ADCReference.Internal1V1, ADCReference.Internal2V56],
  },
  // Same registers as the ATmega328P; only the interrupt vector differs.
  twi: { ...twiConfig, twiInterrupt: vector(39) },
  // Likewise. SCK, MOSI and MISO are PB1, PB2 and PB3: the Mega's pins 52, 51 and 50.
  spi: { ...spiConfig, spiInterrupt: vector(24) },
  spiPins: { sck: 1, mosi: 2, miso: 3 },
  // USART0 has the ATmega328P's registers. Serial1, Serial2 and Serial3 are on pins 18 and 19, 16 and 17, and 14 and 15.
  usarts: { 0: usart(0xc0, 25), 1: usart(0xc8, 36), 2: usart(0xd0, 51), 3: usart(0x130, 54) },
  usartPins: {
    0: { port: 'E', tx: 1, rx: 0 },
    1: { port: 'D', tx: 3, rx: 2 },
    2: { port: 'H', tx: 1, rx: 0 },
    3: { port: 'J', tx: 1, rx: 0 },
  },
  gpior: [0x3e, 0x4a, 0x4b],
  eeprom: { bytes: 4096, ...ATMEGA_EEPROM_REGISTERS, readyInterrupt: vector(30) },
  // ANALOG COMP is vector 28. AIN0 is PE2, on none of the Mega's pins, and AIN1 PE3, its pin 5. MUX5 picks ADC8–15.
  comparator: atmegaComparator(vector(28), { port: 'E', bit: 2 }, { port: 'E', bit: 3 }, 3),
};

// ATmega32U4 values come from avr-libc's iom32u4.h and the datasheet. Its vectors are numbered as the ATmega2560's up
// to the ADC's, so INT0–INT3, INT6, PCINT0 and timers 0 and 1 have the Mega's.
const atmega32u4AdcChannels: ADCMuxConfiguration = {
  0x1e: { type: ADCMuxInputType.Constant, voltage: 1.1 },
  0x1f: { type: ADCMuxInputType.Constant, voltage: 0 },
};
// ADC0, ADC1 and ADC4–ADC7 are on PF0, PF1 and PF4–PF7. ADC8–ADC13, selected with MUX5 set, are on PD4, PD6, PD7, PB4,
// PB5 and PB6.
for (const channel of [0, 1, 4, 5, 6, 7]) {
  atmega32u4AdcChannels[channel] = { type: ADCMuxInputType.SingleEnded, channel };
}
for (let i = 0; i < 6; i++) atmega32u4AdcChannels[0x20 + i] = { type: ADCMuxInputType.SingleEnded, channel: 8 + i };

/** Timer 3's registers are the Mega's, but of its compare outputs only OC3A (PC6) has a pin, and it has no clock pin. */
const atmega32u4Timer3: AVRTimerConfig = {
  ...timer16(0x90, 31, { TIMSK: 0x71, TIFR: 0x38 }, { port: portCConfig, firstPin: 6 }, { port: portCConfig, pin: 0 }),
  compPortB: 0,
  compPortC: 0,
  externalClockPort: 0,
};

export const ATMEGA32U4: AvrChip = {
  flashBytes: 0x8000,
  // LVTTL levels (Table 29-1, 7766J), which the datasheet calls preliminary: VIH min 0.2 VCC + 0.9 V, VIL max
  // 0.2 VCC − 0.1 V.
  inputs: { rising: 1.9, falling: 0.9 },
  sramBytes: 0xa00,
  ports: {
    // PCINT0–7 are on port B. INT0–INT3 are on PD0–PD3, and INT6 on PE6.
    B: { ...portBConfig, pinChange: { ...PCINT0, pinChangeInterrupt: vector(9) } },
    C: { ...portCConfig, pinChange: undefined },
    D: { ...portDConfig, pinChange: undefined, externalInterrupts: megaInterrupts.slice(0, 4) },
    E: { ...portEConfig, externalInterrupts: [null, null, null, null, null, null, megaInterrupts[6]] },
    F: portFConfig,
  },
  timers: [
    {
      ...timer0Config,
      compAInterrupt: vector(21),
      compBInterrupt: vector(22),
      ovfInterrupt: vector(23),
      compPortA: portBConfig.PORT,
      compPinA: 7,
      compPortB: portDConfig.PORT,
      compPinB: 0,
      externalClockPort: portDConfig.PORT,
      externalClockPin: 7,
    },
    timer16(0x80, 16, { TIMSK: 0x6f, TIFR: 0x36 }, { port: portBConfig, firstPin: 5 }, { port: portDConfig, pin: 6 }),
    atmega32u4Timer3,
  ],
  // OC4A and ~OC4A are PC7 and PC6, OC4B and ~OC4B PB6 and PB5, OC4D and ~OC4D PD7 and PD6.
  timer4: {
    TCNT: 0xbe,
    TC4H: 0xbf,
    TCCRA: 0xc0,
    TCCRB: 0xc1,
    TCCRC: 0xc2,
    TCCRD: 0xc3,
    OCRA: 0xcf,
    OCRB: 0xd0,
    OCRC: 0xd1,
    OCRD: 0xd2,
    TIMSK: 0x72,
    TIFR: 0x39,
    compAInterrupt: vector(38),
    compBInterrupt: vector(39),
    compDInterrupt: vector(40),
    ovfInterrupt: vector(41),
    outputs: {
      A: { pin: { port: portCConfig.PORT, bit: 7 }, inverse: { port: portCConfig.PORT, bit: 6 } },
      B: { pin: { port: portBConfig.PORT, bit: 6 }, inverse: { port: portBConfig.PORT, bit: 5 } },
      D: { pin: { port: portDConfig.PORT, bit: 7 }, inverse: { port: portDConfig.PORT, bit: 6 } },
    },
  },
  adc: {
    ...adcConfig,
    numChannels: 14,
    muxInputMask: 0x3f,
    muxChannels: atmega32u4AdcChannels,
    adcInterrupt: vector(29),
    // REFS1:REFS0 = 10 is reserved on this chip, and 11 is the internal 2.56 V reference.
    adcReferences: [ADCReference.AREF, ADCReference.AVCC, ADCReference.Reserved, ADCReference.Internal2V56],
  },
  adcMux5Bit: 5,
  // Same registers as the ATmega328P; only the interrupt vector differs.
  twi: { ...twiConfig, twiInterrupt: vector(36) },
  // Likewise. SCK, MOSI and MISO are PB1, PB2 and PB3, on the Leonardo's ICSP header, not its numbered pins.
  spi: { ...spiConfig, spiInterrupt: vector(24) },
  spiPins: { sck: 1, mosi: 2, miso: 3 },
  // USART1, Serial1 on pins 0 and 1, has the Mega's USART1's registers at the vectors of its USART0. There's no USART0.
  usarts: { 1: usart(0xc8, 25) },
  usartPins: { 1: { port: 'D', tx: 3, rx: 2 } },
  pll: { PLLCSR: 0x49 },
  usb: {
    USBCON: 0xd8,
    USBSTA: 0xd9,
    UDCON: 0xe0,
    UDINT: 0xe1,
    UDIEN: 0xe2,
    UDADDR: 0xe3,
    UDFNUML: 0xe4,
    UDFNUMH: 0xe5,
    UEINTX: 0xe8,
    UENUM: 0xe9,
    UERST: 0xea,
    UECONX: 0xeb,
    UECFG0X: 0xec,
    UECFG1X: 0xed,
    UESTA0X: 0xee,
    UESTA1X: 0xef,
    UEIENX: 0xf0,
    UEDATX: 0xf1,
    UEBCLX: 0xf2,
    UEBCHX: 0xf3,
    UEINT: 0xf4,
    endpoints: 7,
    generalInterrupt: vector(10),
    endpointInterrupt: vector(11),
  },
  gpior: [0x3e, 0x4a, 0x4b],
  eeprom: { bytes: 1024, ...ATMEGA_EEPROM_REGISTERS, readyInterrupt: vector(30) },
};
