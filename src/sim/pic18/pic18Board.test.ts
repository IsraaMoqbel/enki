import { describe, expect, test } from 'vitest';
import { changes, intervals } from '../pic/testBoard';
import { PIC18F4550 } from './chips';
import { Pic18Board } from './pic18Board';
import { emptyProgram } from './pic18Hex';
import { assemble } from './testAssembler';

// Section and register numbers are from the PIC18F4550 datasheet (DS39632E).

/** XT crystal; the watchdog, low-voltage programming and PORTB's analog inputs off; CCP2 on RC1. */
const CONFIG = [0x00, 0x00, 0x1f, 0x1e, 0x00, 0x81, 0x81, 0x00, 0x0f, 0xc0, 0x0f, 0xe0, 0x0f, 0x40];

/** A board running `source`, on a 4 MHz crystal (1 µs per instruction cycle), with `config` changed from CONFIG. */
function pic18(source: string, config: Record<number, number> = {}) {
  const program = emptyProgram(PIC18F4550);
  program.bytes.set(assemble(`${source}\n bra $`).bytes);
  program.config.set(CONFIG);
  for (const [index, value] of Object.entries(config)) program.config[Number(index)] = value;
  return new Pic18Board(4_000_000, program);
}

const microseconds = (times: number[]) => intervals(times).map((seconds) => Math.round(seconds * 1e6));

describe('ports (section 10.0)', () => {
  test('LATx drives the outputs; a write to PORTx goes to LATx; PORTx reads the pins', () => {
    const board = pic18(' clrf trisd\n movlw 0x5a\n movwf portd\n bsf trisd, 1\n movff latd, 0x20\n movff portd, 0x21');
    board.drive('RD1', false);
    board.run(0.0001);
    expect(['RD0', 'RD1', 'RD3', 'RD6'].map((pin) => board.level(pin))).toEqual(['low', 'input', 'high', 'high']);
    expect([board.cpu.read(0x20), board.cpu.read(0x21)]).toEqual([0x5a, 0x58]);
  });

  test('BCF on LATx keeps the other outputs, even if a load holds a pin low', () => {
    const board = pic18(' clrf trisb\n setf latb\n bcf latb, 0');
    board.drive('RB7', false);
    board.run(0.0001);
    board.drive('RB7', null);
    expect(board.level('RB7')).toBe('high');
    expect(board.level('RB0')).toBe('low');
  });

  test('RC4 and RC5 are inputs only, without TRIS bits', () => {
    const board = pic18(' clrf trisc\n setf latc\n movff trisc, 0x20\n movff portc, 0x21');
    board.drive('RC4', true);
    board.run(0.0001);
    expect([board.level('RC0'), board.level('RC4'), board.level('RC5')]).toEqual(['high', 'input', 'input']);
    expect(board.cpu.read(0x20)).toBe(0x00);
    expect(board.cpu.read(0x21) & 0x30).toBe(0x10);
    expect(board.pins.map((pin) => pin.name)).not.toContain('RC4');
  });

  test('INTCON2’s RBPU turns on PORTB’s pull-ups, and PORTE’s RDPU those of PORTD', () => {
    const board = pic18(' movff portb, 0x20\n movff portd, 0x21\n bcf intcon2, 7\n bsf porte, 7\n movff portb, 0x22\n movff portd, 0x23\n movff porte, 0x24');
    board.run(0.0001);
    expect([0x20, 0x21, 0x22, 0x23].map((address) => board.cpu.read(address))).toEqual([0, 0, 0xff, 0xff]);
    expect(board.cpu.read(0x24)).toBe(0x80);
  });

  test('ADCON1 makes AN0 up to some channel analog, and those pins read as 0', () => {
    const board = pic18(' movlw 0x0e\n movwf adcon1\n movff porta, 0x20\n movlw 0x0f\n movwf adcon1\n movff porta, 0x21\n movlw 0x0b\n movwf adcon1\n movff porta, 0x22');
    for (const pin of ['RA0', 'RA1', 'RA3', 'RA5']) board.drive(pin, true);
    board.run(0.0001);
    expect([0x20, 0x21, 0x22].map((address) => board.cpu.read(address))).toEqual([0x2a, 0x2b, 0x20]);
  });

  test('with PBADEN, PORTB’s analog pins start analog', () => {
    const board = pic18(' movff portb, 0x20\n movff adcon1, 0x21', { 5: 0x83 });
    board.drive('RB0', true);
    board.drive('RB5', true);
    board.run(0.0001);
    expect([board.cpu.read(0x20), board.cpu.read(0x21)]).toEqual([0x20, 0x00]);
  });

  test('INT0, INT1 and INT2 set their flags on the edge INTCON2 picks; RB4–RB7 changes set RBIF', () => {
    const board = pic18(' bcf intcon2, 5');
    board.run(0.00001);
    const flags = () => [board.cpu.read(0xff2) & 0x03, board.cpu.read(0xff0) & 0x03];
    for (const pin of ['RB0', 'RB1', 'RB2']) board.drive(pin, true);
    board.run(0.00001);
    expect(flags()).toEqual([0x02, 0x02]); // INT0 and INT2 on rising edges; INT1 on a falling one
    board.drive('RB1', false);
    board.drive('RB6', true);
    board.run(0.00001);
    expect(flags()).toEqual([0x03, 0x03]);
  });
});

describe('Timer0 (section 11.0)', () => {
  test('in 8-bit mode with a 1:4 prescaler it overflows every 1024 µs, setting TMR0IF', () => {
    // Each time TMR0IF is set, the program clears it and toggles RD0.
    const board = pic18(' clrf trisd\n movlw 0xc1\n movwf t0con\nloop:\n btfss intcon, tmr0if\n bra loop\n bcf intcon, tmr0if\n btg latd, 0\n bra loop');
    // The loop sees the flag within its 3 cycles, so each edge comes up to 3 µs after the overflow.
    const times = microseconds(changes(board, 'RD0', 0.006)).slice(1);
    expect(times).toHaveLength(4);
    for (const interval of times) expect(Math.abs(interval - 1024)).toBeLessThanOrEqual(3);
    expect(times.reduce((sum, interval) => sum + interval)).toBeCloseTo(4096, -1);
  });

  test('in 16-bit mode TMR0H is a buffer, read and written along with TMR0L', () => {
    const board = pic18(
      ' movlw 0x08\n movwf t0con\n movlw 0x12\n movwf tmr0h\n movlw 0xfe\n movwf tmr0l\n bsf t0con, 7\n nop\n nop\n nop\n movff tmr0l, 0x20\n movff tmr0h, 0x21',
    );
    board.run(0.0001);
    // The write holds TMR0 still for its cycle and two more, so it counts in the last two NOPs, from 0x12FE to 0x1300.
    expect([board.cpu.read(0x20), board.cpu.read(0x21)]).toEqual([0x00, 0x13]);
  });

  test('counts edges on T0CKI (RA4) in place of instruction cycles', () => {
    const board = pic18(' movlw 0xe8\n movwf t0con');
    board.run(0.00001);
    for (let edge = 0; edge < 5; edge++) {
      board.drive('RA4', true);
      board.run(0.00001);
      board.drive('RA4', false);
      board.run(0.00001);
    }
    expect(board.cpu.read(0xfd6)).toBe(5);
  });
});

describe('the watchdog timer (section 25.2)', () => {
  test('with WDTEN, it resets the chip after 4 ms times its postscaler unless CLRWDT runs', () => {
    const board = pic18(' bcf rcon, 7\n movlw 0x55\n movwf 0x20', { 3: 0x03 }); // WDTEN, WDTPS 1:2
    board.run(0.0075);
    expect(board.cpu.read(0xfd0) & 0x08).toBe(0x08);
    board.run(0.001);
    expect(board.cpu.read(0xfd0) & 0x08).toBe(0); // TO clear: the watchdog reset the chip
    const cleared = pic18('loop:\n clrwdt\n bra loop', { 3: 0x01 });
    cleared.run(0.02);
    expect(cleared.cpu.read(0xfd0) & 0x08).toBe(0x08);
  });

  test('without WDTEN, SWDTEN turns it on; it wakes a sleeping chip', () => {
    const board = pic18(' bsf wdtcon, 0\n sleep\n bsf 0x20, 0', { 3: 0x00 }); // WDTPS 1:1
    board.run(0.003);
    expect([board.cpu.sleeping, board.cpu.read(0x20)]).toEqual([true, 0]);
    board.run(0.002);
    expect([board.cpu.sleeping, board.cpu.read(0x20), board.cpu.read(0xfd0) & 0x0c]).toEqual([false, 1, 0]);
  });
});

describe('Timer1 and Timer3 (sections 12.0 and 14.0)', () => {
  test('count instruction cycles through their prescalers and set TMR1IF and TMR3IF when they overflow', () => {
    // From 0xFF00, Timer1 at 1:1 overflows after 256 µs, Timer3 at 1:2 after 512 µs.
    const board = pic18(' setf tmr1h\n setf tmr3h\n movlw 0x01\n movwf t1con\n movlw 0x11\n movwf t3con');
    board.run(0.0003);
    expect([board.cpu.read(0xf9e) & 0x01, board.cpu.read(0xfa1) & 0x02]).toEqual([0x01, 0]);
    board.run(0.0003);
    expect(board.cpu.read(0xfa1) & 0x02).toBe(0x02);
  });

  test('with RD16, reading TMR1L loads TMR1H with the high byte, and writing TMR1L loads the high byte from it', () => {
    const board = pic18(
      ' movlw 0x80\n movwf t1con\n movlw 0x34\n movwf tmr1h\n movff tmr1h, 0x20\n movlw 0x56\n movwf tmr1l\n movff tmr1l, 0x21\n movff tmr1h, 0x22',
    );
    board.run(0.0001);
    // TMR1H reads back the buffer it was written to; TMR1L's write took it as the high byte, and TMR1L's read loaded it.
    expect([0x20, 0x21, 0x22].map((address) => board.cpu.read(address))).toEqual([0x34, 0x56, 0x34]);
    expect(board.cpu.data[0xfcf]).toBe(0x34);
  });
});

describe('CCP1 and CCP2 (sections 15.0 and 16.0)', () => {
  test('CCP1 makes PWM on RC2 from Timer2: high for the duty cycle at the start of each period', () => {
    // PR2 = 99 with a 1:4 prescaler: 400 µs periods; a duty cycle of 400 steps of a quarter count is 100 µs.
    const board = pic18(' bcf trisc, 2\n movlw 99\n movwf pr2\n movlw 25\n movwf ccpr1l\n movlw 0x0c\n movwf ccp1con\n movlw 0x05\n movwf t2con');
    const times = microseconds(changes(board, 'RC2', 0.002));
    expect(times.slice(2, 6)).toEqual([300, 100, 300, 100]);
  });

  test('CCP2 compares with Timer3 when T3CON’s T3CCP1 says so, and toggles RC1 at each match', () => {
    const board = pic18(' bcf trisc, 1\n movlw 0x02\n movwf ccp2con\n movlw 100\n movwf ccpr2l\n movlw 0x09\n movwf t3con\nloop:\n btfss pir2, ccp2if\n bra loop\n bcf pir2, ccp2if\n clrf tmr3l\n bra loop');
    expect(board.level('RC1')).toBe('input');
    const times = microseconds(changes(board, 'RC1', 0.001));
    expect(times.length).toBeGreaterThanOrEqual(5);
    for (const interval of times.slice(1)) expect(Math.abs(interval - 104)).toBeLessThanOrEqual(4);
  });
});

describe('the A/D converter (section 21.0)', () => {
  test('converts AN0 after ADCON2’s acquisition time, in 12 TAD and a cycle, right justified', () => {
    // ADCS FOSC/8: TAD is 2 µs; ACQT 4 TAD of acquisition, then 12 TAD and a cycle of conversion (as in MPLAB X): GO is
    // set for 33 µs, from 7 µs.
    const board = pic18(' movlw 0x0e\n movwf adcon1\n movlw 0x91\n movwf adcon2\n movlw 0x01\n movwf adcon0\n bsf adcon0, 1\nwait:\n btfsc adcon0, 1\n bra wait\n movff adresh, 0x20\n movff adresl, 0x21\n bsf 0x22, 0');
    board.setVoltage('RA0', 2.5);
    board.run(0.000038);
    expect([board.cpu.read(0xfc2) & 0x02, board.cpu.read(0x22)]).toEqual([0x02, 0]);
    board.run(0.00001);
    expect([board.cpu.read(0x20), board.cpu.read(0x21), board.cpu.read(0x22)]).toEqual([0x02, 0x00, 1]);
    expect(board.cpu.read(0xf9e) & 0x40).toBe(0x40);
  });

  test('VCFG takes the references from AN3 and AN2; left justified, ADRESH has the high 8 bits', () => {
    const board = pic18(' movlw 0x3b\n movwf adcon1\n movlw 0x01\n movwf adcon2\n movlw 0x01\n movwf adcon0\n bsf adcon0, 1\nwait:\n btfsc adcon0, 1\n bra wait\n movff adresh, 0x20\n movff adresl, 0x21');
    board.setVoltage('RA3', 4);
    board.setVoltage('RA2', 1);
    board.setVoltage('RA0', 2.5);
    board.run(0.0001);
    expect([board.cpu.read(0x20), board.cpu.read(0x21)]).toEqual([0x80, 0x00]);
  });
});

describe('the EUSART (section 20.0)', () => {
  test('sends at the baud rate BRG16 and SPBRGH:SPBRG set, and receives what the serial monitor sends', () => {
    // BRG16 and BRGH: 4 MHz / (4 × (103 + 1)) is 9615 baud, so a 10-bit frame takes 1040 µs, and the serial monitor
    // has the byte at its stop bit's middle, 988 µs after it starts, about 10 µs after the program starts.
    const board = pic18(' bsf rcsta, 7\n bsf baudcon, 3\n movlw 103\n movwf spbrg\n movlw 0x24\n movwf txsta\n bsf rcsta, 4\n movlw 0x41\n movwf txreg\nwait:\n btfss pir1, rcif\n bra wait\n movff rcreg, 0x20');
    const sent: [number, number][] = [];
    board.onSerialOutput((byte) => sent.push([byte, Math.round(board.timeSeconds * 1e6)]));
    board.run(0.0005);
    board.sendSerial('Z');
    board.run(0.002);
    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe(0x41);
    expect(Math.abs(sent[0][1] - 998)).toBeLessThanOrEqual(10);
    expect(board.cpu.read(0x20)).toBe(0x5a);
  });
});
