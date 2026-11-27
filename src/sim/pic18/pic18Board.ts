import type { PinInfo } from '../board';
import { Ccp } from '../pic/ccp';
import { Comparators } from '../pic/comparator';
import { DataEeprom } from '../pic/eeprom';
import type { CcpModule } from '../pic/chips';
import { PIC18_MSSP, Mssp } from '../pic/mssp';
import { ARDUINO_PINS, PicBoardBase } from '../pic/picBoard';
import type { PicPeripheral } from '../pic/picCpu';
import { PicPorts, type PortsLayout } from '../pic/picPorts';
import { PIC18_TIMER1, PIC18_TIMER3, Timer1 } from '../pic/timer1';
import { PIC18_TIMER2, Timer2 } from '../pic/timer2';
import { PIC18_USART, Usart } from '../pic/usart';
import { Adc } from './adc';
import { PIC18F4550 } from './chips';
import { INTCON, INTCON2, INTCON3, Pic18Cpu } from './pic18Cpu';
import type { Pic18Program } from './pic18Hex';
import { Timer0 } from './timer0';
import { Watchdog } from './watchdog';

// The PIC18F4550's peripherals, from its datasheet (DS39632E): section 10.0 (I/O ports), Register 21-2 (ADCON1's
// PCFG), sections 15.0 and 16.0 (CCP1, CCP2) and Register 14-1 (T3CON's T3CCP bits).

const PORTE = 0xf84;
const T3CON = 0xfb1;
// CONFIG3H (Register 25-5): PBADEN makes PORTB's analog pins analog at reset; CCP2MX puts CCP2 on RC1 (set) or RB3.
const CONFIG3H = 5;
const PBADEN = 0x02;
const CCP2MX = 0x01;
// T3CON: T3CCP2 gives both CCP modules Timer3; T3CCP1 alone gives CCP2 Timer3 and CCP1 Timer1.
const T3CCP2 = 0x40;
const T3CCP1 = 0x08;

/** The pin on each A/D channel, AN0 to AN12. */
export const PIC18F4550_CHANNELS = [
  ...['RA0', 'RA1', 'RA2', 'RA3', 'RA5', 'RE0', 'RE1', 'RE2'],
  ...['RB2', 'RB3', 'RB1', 'RB4', 'RB0'],
];

/**
 * The PIC18F4550's ports. RA6 is OSC2 with a crystal, and RE3 the MCLR pin, so neither is a port here; RC4 and RC5,
 * USB's D− and D+, are inputs only, without TRIS bits; RC3 doesn't exist (its pin is VUSB). INTCON2's RBPU turns on
 * PORTB's pull-ups and PORTE's RDPU PORTD's. INT0, INT1 and INT2 are on RB0, RB1 and RB2. PCFG makes AN0 up to some
 * channel analog: 0000 to 0010 all 13, then one fewer each step, and 1111 none.
 */
export function pic18f4550Ports(config: Uint8Array): PortsLayout {
  return {
    ports: [0x3f, 0xff, 0xf7, 0xff, 0x07],
    registers: (port) => ({ port: 0xf80 + port, tris: 0xf92 + port, lat: 0xf89 + port }),
    trisBits: { 0: 0x7f, 1: 0xff, 2: 0xc7, 3: 0xff, 4: 0x07 },
    controlBits: { 4: 0x80 },
    openDrain: [],
    // Table 1-3: RA4, PORTC but RC4 and RC5, PORTD and PORTE are Schmitt triggers as port inputs, and RB0–RB2 while
    // they're INT0–INT2 (INTCON's INT0IE, INTCON3's INT1IE and INT2IE).
    schmitt: (data, pin) => {
      if (pin === 'RB0') return (data[INTCON] & 0x10) !== 0;
      if (pin === 'RB1') return (data[INTCON3] & 0x08) !== 0;
      if (pin === 'RB2') return (data[INTCON3] & 0x10) !== 0;
      return pin === 'RA4' || /^R[DE]/.test(pin) || (/^RC/.test(pin) && pin !== 'RC4' && pin !== 'RC5');
    },
    intcon: INTCON,
    pullUps: (data, port) => {
      if (port === 1) return data[INTCON2] & 0x80 ? 0 : 0xff;
      if (port === 3) return data[PORTE] & 0x80 ? 0xff : 0;
      return 0;
    },
    pullUpRegisters: [INTCON2],
    interrupts: [
      { pin: 'RB0', flags: INTCON, flag: 0x02, edge: [INTCON2, 0x40] },
      { pin: 'RB1', flags: INTCON3, flag: 0x01, edge: [INTCON2, 0x20] },
      { pin: 'RB2', flags: INTCON3, flag: 0x02, edge: [INTCON2, 0x10] },
    ],
    analog: {
      adcon1: 0xfc1,
      writable: 0x3f,
      // Table 4-4: ADCON1 resets to --00 0qqq, where PBADEN leaves AN8–AN12 (on PORTB) digital.
      reset: config[CONFIG3H] & PBADEN ? 0x00 : 0x07,
      channels: PIC18F4550_CHANNELS,
      analogChannels: (adcon1) => {
        const pcfg = adcon1 & 0x0f;
        return (1 << (pcfg < 3 ? 13 : 15 - pcfg)) - 1;
      },
    },
  };
}

/** CCP1 on RC2, and CCP2 on RC1 or RB3; CCP2's special event trigger also starts the A/D. */
function ccpModules(config: Uint8Array): CcpModule[] {
  return [
    {
      con: 0xfbd,
      low: 0xfbe,
      high: 0xfbf,
      writable: 0xff,
      pin: 'RC2',
      flags: 0xf9e,
      flag: 0x04,
      startsAdc: false,
      toggles: true,
      matchesWhenEqual: true,
    },
    {
      con: 0xfba,
      low: 0xfbb,
      high: 0xfbc,
      writable: 0x3f,
      pin: config[CONFIG3H] & CCP2MX ? 'RC1' : 'RB3',
      flags: 0xfa1,
      flag: 0x01,
      startsAdc: true,
      toggles: true,
      matchesWhenEqual: true,
    },
  ];
}

/**
 * The PIC18F4550's pins for parts, named by port as on the PIC16F877A, which it shares a pinout with, and standing in
 * for the same Arduino Uno pins. AN0–AN7 are offered as analog inputs; PORTB's AN8–AN12 stay digital, as PBADEN off
 * leaves them. The input-only RC4 and RC5 aren't offered. Only PORTB has pull-ups for buttons, as on the PIC16s.
 */
export function pic18f4550Pins(): PinInfo[] {
  const ports = pic18f4550Ports(new Uint8Array(14));
  return ports.ports.flatMap((bits, port) =>
    Array.from({ length: 8 }, (_, bit) => bit)
      .filter((bit) => bits & ports.trisBits[port] & (1 << bit))
      .map((bit) => {
        const name = `R${'ABCDE'[port]}${bit}`;
        const channel = PIC18F4550_CHANNELS.indexOf(name);
        const analog = channel >= 0 && channel < 8;
        return {
          name,
          digital: true,
          analog,
          pwm: name === 'RC2' || name === 'RC1',
          code: name,
          ...(analog && { analogCode: `AN${channel}` }),
          ...(ARDUINO_PINS[name] && { arduino: ARDUINO_PINS[name] }),
          pullUp: name.startsWith('RB'),
        };
      }),
  );
}

/**
 * A PIC18F4550 on a breadboard with a crystal, running a program, as parts see it: the CPU with its ports, Timer0 to
 * Timer3, the watchdog, the A/D, CCP1 and CCP2, the EUSART, the MSSP as an I2C controller, the comparators and the data
 * EEPROM, which is `eeprom` if given (see PicBoard). USB and the streaming parallel port aren't simulated.
 */
export class Pic18Board extends PicBoardBase {
  readonly cpu: Pic18Cpu;
  readonly eeprom: DataEeprom;

  constructor(clockHz: number, program: Pic18Program, random: (() => number) | null = null, eeprom?: Uint8Array) {
    const cpu = new Pic18Cpu(PIC18F4550, program);
    const { config } = program;
    const ports = new PicPorts(cpu, pic18f4550Ports(config));
    const timer1 = new Timer1(cpu, clockHz, ports, PIC18_TIMER1);
    const timer3 = new Timer1(cpu, clockHz, ports, PIC18_TIMER3);
    const timer2 = new Timer2(cpu, PIC18_TIMER2);
    const adc = new Adc(cpu, clockHz, ports, PIC18F4550_CHANNELS);
    const [ccp1, ccp2] = ccpModules(config);
    const timerFor = (timer3Bits: number) => () => (cpu.data[T3CON] & timer3Bits ? timer3 : timer1);
    const ccps = [
      new Ccp(cpu, ports, { capture: [timer1, timer3], timer: timerFor(T3CCP2), pwm: timer2 }, ccp1, adc),
      new Ccp(cpu, ports, { capture: [timer1, timer3], timer: timerFor(T3CCP2 | T3CCP1), pwm: timer2 }, ccp2, adc),
    ];
    const usart = new Usart(cpu, ports, { tx: 'RC6', rx: 'RC7' }, PIC18_USART);
    const mssp = new Mssp(cpu, PIC18_MSSP);
    // Peripherals tick in this order: the CCP modules after the timers they follow, and the A/D before both, so a
    // conversion that ends in a cycle is done before CCP2 can start another in it (as in MPLAB X).
    const peripherals: PicPeripheral[] = [ports, new Timer0(cpu, ports), new Watchdog(cpu, clockHz), adc];
    const dataEeprom = new DataEeprom(cpu, clockHz, PIC18F4550.eeprom, eeprom);
    const comparators = new Comparators(cpu, ports, PIC18F4550.comparators);
    peripherals.push(timer1, timer3, timer2, ...ccps, usart, mssp, dataEeprom, comparators);
    cpu.peripherals.push(...peripherals);
    super({ cpu, clockHz, pins: pic18f4550Pins(), ports, usart, mssp, debugPort: PIC18F4550.debugPort, random });
    this.cpu = cpu;
    this.eeprom = dataEeprom;
  }
}
