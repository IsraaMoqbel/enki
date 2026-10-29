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
  timer0Config,
  timer1Config,
  timer2Config,
  twiConfig,
  type ADCConfig,
  type ADCMuxConfiguration,
  type AVRExternalInterrupt,
  type AVRPortConfig,
  type AVRTimerConfig,
  type TWIConfig,
} from 'avr8js';

/** The parts of an AVR chip that the simulator needs to know about. */
export interface AvrChip {
  flashBytes: number;
  /** Data memory above the first 256 bytes (registers and I/O), as avr8js counts it: RAMEND + 1 - 0x100. */
  sramBytes: number;
  /** Ports by letter. */
  ports: Record<string, AVRPortConfig>;
  timers: AVRTimerConfig[];
  adc: ADCConfig;
  /** The I2C controller ("two-wire interface"). */
  twi: TWIConfig;
}

/** avr8js's built-in configurations are for the ATmega328P. */
export const ATMEGA328P: AvrChip = {
  flashBytes: 0x8000,
  sramBytes: 0x800,
  ports: { B: portBConfig, C: portCConfig, D: portDConfig },
  timers: [timer0Config, timer1Config, timer2Config],
  adc: adcConfig,
  twi: twiConfig,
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
};
