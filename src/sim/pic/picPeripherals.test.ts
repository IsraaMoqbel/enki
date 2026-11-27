import { describe, expect, test } from 'vitest';
import type { I2cDevice } from '../board';
import { Circuit } from '../circuit';
import type { PicBoard } from './picBoard';
import { changes, intervals, pic, withInterrupts } from './testBoard';

// The A/D converter, CCP modules, USART and I2C controller of the PIC16F877A. Section numbers are from its datasheet
// (DS39582B). Programs run on a 4 MHz crystal: 1 µs per instruction cycle.

const ADRESH = 0x1e;
const ADRESL = 0x9e;
const CCPR1L = 0x15;
const CCPR1H = 0x16;
const RCSTA = 0x18;
const OERR = 0x02;

/** Collects what `board` sends from its serial port, as text. */
function serialText(board: PicBoard): () => string {
  let text = '';
  board.onSerialOutput((byte) => (text += String.fromCharCode(byte)));
  return () => text;
}

/** The last complete line of `text`. */
function lastLine(text: string): string | undefined {
  return text.split('\r\n').at(-2);
}

// Sets up the serial port at 9615 baud (SPBRG = 25 with BRGH) and gives a `send` routine for the byte in W.
const SERIAL_SETUP = `
    bsf status, rp0
    movlw 25
    movwf spbrg
    movlw 0x24 ; TXEN, BRGH
    movwf txsta
    bcf status, rp0
    movlw 0x80 ; SPEN
    movwf rcsta`;
const SEND = `
  send:
    btfss pir1, txif
    goto send
    movwf txreg
    return`;

/**
 * Subtracts `amount` from the 16-bit number in 0x21:0x20 as many times as it goes, then sends that count as a digit.
 */
function sendDigit(amount: number, label: string): string {
  return `
    clrf 0x22
  ${label}:
    movlw ${amount & 0xff}
    subwf 0x20, w
    movwf 0x23
    movlw ${amount >> 8}
    btfss status, c
    movlw ${(amount >> 8) + 1}
    subwf 0x21, w
    btfss status, c
    goto ${label}_done
    movwf 0x21
    movf 0x23, w
    movwf 0x20
    incf 0x22, f
    goto ${label}
  ${label}_done:
    movf 0x22, w
    addlw 0x30
    call send`;
}

// Reads AN0 over and over, and sends each reading as four digits and a new line.
const KNOB_TO_SERIAL = `
    ${SERIAL_SETUP}
    bsf status, rp0
    movlw 0x8e ; right justified; AN0 is the only analog pin (PCFG 1110)
    movwf adcon1
    bcf status, rp0
    movlw 0x41 ; FOSC/8, AN0, A/D on
    movwf adcon0
  loop:
    bsf adcon0, go
  wait:
    btfsc adcon0, go
    goto wait
    movf adresh, w
    movwf 0x21
    bsf status, rp0
    movf adresl, w
    bcf status, rp0
    movwf 0x20
    ${sendDigit(1000, 'thousands')}
    ${sendDigit(100, 'hundreds')}
    ${sendDigit(10, 'tens')}
    movf 0x20, w
    addlw 0x30
    call send
    movlw 0x0d
    call send
    movlw 0x0a
    call send
    goto loop
    ${SEND}`;

describe('a potentiometer reading over serial', () => {
  test('the knob on AN0 shows over the serial port as it turns', () => {
    const board = pic(KNOB_TO_SERIAL);
    const knob = { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'RA0' }, value: 512 } as const;
    const circuit = new Circuit(board, [knob]);
    const text = serialText(board);
    board.run(0.05);
    expect(lastLine(text())).toBe('0512');
    circuit.setInput('knob', 1023);
    board.run(0.05);
    expect(lastLine(text())).toBe('1023');
    circuit.setInput('knob', 0);
    board.run(0.05);
    expect(lastLine(text())).toBe('0000');
  });

  test('bytes go out one frame apart: 10 bits at 9615 baud', () => {
    const board = pic(KNOB_TO_SERIAL);
    const times: number[] = [];
    board.onSerialOutput(() => times.push(board.timeSeconds));
    board.run(0.02);
    expect(times.length).toBeGreaterThan(10);
    // To the instruction: the monitor reads each byte at its stop bit's middle, timed from a start bit it sees at the
    // end of an instruction.
    for (const interval of intervals(times)) expect(Math.abs(interval - (10 * 16 * 26) / 4_000_000)).toBeLessThanOrEqual(2e-6);
  });
});

describe('the A/D converter', () => {
  /** Converts AN0 once with ADCON1 = `adcon1`, leaving the result in ADRESH:ADRESL. */
  const convert = (adcon1: number) =>
    pic(`
        bsf status, rp0
        movlw ${adcon1}
        movwf adcon1
        bcf status, rp0
        movlw 0x41
        movwf adcon0
        bsf adcon0, go
        goto $`);

  test('ADFM picks right or left justified results (section 11.4.1)', () => {
    for (const [adcon1, high, low] of [
      [0x8e, 0x02, 0x9a],
      [0x0e, 0xa6, 0x80],
    ]) {
      const board = convert(adcon1);
      board.setVoltage('RA0', (666 / 1024) * 5 + 0.001);
      board.run(0.001);
      expect([board.cpu.read(ADRESH), board.cpu.read(ADRESL)]).toEqual([high, low]);
    }
  });

  test('with PCFG = 0001 the references are AN3 and VSS', () => {
    const board = convert(0x81);
    board.setVoltage('RA3', 2.5);
    board.setVoltage('RA0', 1.25);
    board.run(0.001);
    expect((board.cpu.read(ADRESH) << 8) | board.cpu.read(ADRESL)).toBe(512);
  });

  test('only analog pins take a voltage', () => {
    const board = convert(0x8e);
    expect(board.pins.filter((pin) => pin.analog).map((pin) => pin.analogCode)).toEqual(
      ['AN0', 'AN1', 'AN2', 'AN3', 'AN4', 'AN5', 'AN6', 'AN7'],
    );
    expect(() => board.setVoltage('RB0', 1)).toThrow(RangeError);
  });

  test('on its RC clock it converts during SLEEP and wakes the chip', () => {
    const board = pic(`
        bsf status, rp0
        bsf pie1, adie
        movlw 0x8e
        movwf adcon1
        bcf status, rp0
        bsf intcon, peie
        movlw 0xc1 ; RC clock, AN0, A/D on
        movwf adcon0
      loop:
        bsf adcon0, go
        sleep
        incf 0x70, f
        bcf pir1, adif
        goto loop`);
    board.setVoltage('RA0', 5);
    board.run(0.001);
    // After 8 cycles of setup, each conversion is 11.5 TAD of 4 µs: 46 cycles, in which BSF and SLEEP run. INCF, BCF
    // and GOTO take 4 more.
    expect(board.cpu.read(0x70)).toBe(Math.floor((1000 - 8) / (46 + 4)));
    expect(board.cpu.read(ADRESL)).toBe(0xff);
  });
});

describe('the CCP modules', () => {
  // 1 kHz PWM on RC2: PR2 = 249 with a 1:4 prescaler is 1000 instruction cycles a period.
  const pwm = (duty: number) =>
    pic(`
        bsf status, rp0
        bcf trisc, 2
        movlw 249
        movwf pr2
        bcf status, rp0
        movlw ${duty >> 2}
        movwf ccpr1l
        movlw ${0x0c | ((duty & 3) << 4)}
        movwf ccp1con
        movlw 0x05 ; Timer2 on, prescaler 1:4
        movwf t2con
        goto $`);

  test.each([
    [250, 0.25],
    [500, 0.5],
    [1000, 1],
  ])('PWM with a duty cycle of %i lights an LED to %f', (duty, brightness) => {
    const board = pwm(duty);
    const circuit = new Circuit(board, [{ id: 'led', kind: 'led', name: 'led1', pins: { pin: 'RC2' } }]);
    board.run(0.01);
    circuit.readOutputs();
    board.run(0.02);
    expect(circuit.readOutputs().get('led')).toBeCloseTo(brightness, 2);
  });

  test('PWM sounds a buzzer at the Timer2 period: 1 kHz', () => {
    const board = pwm(500);
    const circuit = new Circuit(board, [{ id: 'buzzer', kind: 'buzzer', name: 'buzzer1', pins: { pin: 'RC2' } }]);
    board.run(0.01);
    expect(circuit.readOutputs().get('buzzer')).toBeCloseTo(1000, 0);
    expect(board.pins.filter((pin) => pin.pwm).map((pin) => pin.name)).toEqual(['RC1', 'RC2']);
  });

  test('PWM needs the pin to be an output', () => {
    const board = pic(`
        movlw 0x80
        movwf ccpr1l
        movlw 0x0c
        movwf ccp1con
        movlw 0x04
        movwf t2con
        goto $`);
    expect(changes(board, 'RC2', 0.01)).toEqual([]);
    expect(board.level('RC2')).toBe('input');
  });

  test('compare mode sets RC2 when TMR1 reaches CCPR1 (section 8.2)', () => {
    const board = pic(`
        bsf status, rp0
        bcf trisc, 2
        bcf status, rp0
        movlw 0x03
        movwf ccpr1h
        movlw 0xe8
        movwf ccpr1l
        movlw 0x08 ; compare, set the pin on a match
        movwf ccp1con
        movlw 0x01 ; Timer1 on, instruction cycles
        movwf t1con
        goto $`);
    const levels: string[] = [];
    board.watch('RC2', (level) => levels.push(level));
    const times = changes(board, 'RC2', 0.002);
    expect(levels).toEqual(['low', 'high']);
    // CCPR1 = 1000 counts after Timer1 starts, at instruction cycle 10.
    expect(times[1]).toBeCloseTo(0.00101, 5);
  });

  test('a special event trigger makes CCPR1 the period of Timer1', () => {
    const board = pic(
      withInterrupts(
        `
          bsf status, rp0
          bcf trisb, 0
          bsf pie1, ccp1ie
          bcf status, rp0
          movlw 0x13
          movwf ccpr1h
          movlw 0x87
          movwf ccpr1l
          movlw 0x0b ; compare, special event trigger
          movwf ccp1con
          movlw 0x01
          movwf t1con
          bsf intcon, peie
          bsf intcon, gie`,
        `
          bcf pir1, ccp1if
          movlw 0x01
          xorwf portb, f`,
      ),
    );
    const toggles = changes(board, 'RB0', 0.03).slice(1);
    expect(toggles.length).toBeGreaterThanOrEqual(5);
    // TMR1 counts from 0 to 0x1387 (4999).
    for (const interval of intervals(toggles)) expect(interval).toBeCloseTo(0.005, 5);
  });

  test('capture copies TMR1 into CCPR1 on a rising edge at RC2', () => {
    const board = pic(`
        movlw 0x05 ; capture every rising edge
        movwf ccp1con
        movlw 0x01
        movwf t1con
        goto $`);
    board.run(0.003);
    board.drive('RC2', true);
    const captured = (board.cpu.read(CCPR1H) << 8) | board.cpu.read(CCPR1L);
    expect(captured).toBeGreaterThan(2990);
    expect(captured).toBeLessThan(3000);
    expect(board.cpu.read(0x0c) & 0x04).toBe(0x04);
    board.drive('RC2', false);
    board.run(0.001);
    expect((board.cpu.read(CCPR1H) << 8) | board.cpu.read(CCPR1L)).toBe(captured);
  });
});

describe('the serial port', () => {
  // Echoes each byte it receives, plus one.
  const ECHO = `
      ${SERIAL_SETUP}
      bsf rcsta, cren
    loop:
      btfss pir1, rcif
      goto loop
      movf rcreg, w
      addlw 1
      call send
      goto loop
      ${SEND}`;

  test('receives bytes in RCREG', () => {
    const board = pic(ECHO);
    const text = serialText(board);
    board.sendSerial('HAL');
    board.run(0.01);
    expect(text()).toBe('IBM');
  });

  test('a third byte that arrives before the program reads RCREG is lost, and OERR is set', () => {
    const board = pic(`${SERIAL_SETUP}\n bsf rcsta, cren\n goto $`);
    board.sendSerial('abc');
    board.run(0.01);
    expect(board.cpu.read(RCSTA) & OERR).toBe(OERR);
  });

  test('TX idles high while the serial port is on', () => {
    const board = pic(`${SERIAL_SETUP}\n goto $`);
    expect(board.level('RC6')).toBe('input');
    board.run(0.001);
    expect(board.level('RC6')).toBe('high');
  });

  // Roadmap week 64: the serial monitor holds RX high, as a USB-serial adapter does, and sends there a bit at a time.
  test('RX is held high by the serial monitor, and shows each bit it sends', () => {
    const board = pic(ECHO);
    expect(board.level('RC7')).toBe('high');
    board.run(0.001);
    const levels: string[] = [];
    board.watch('RC7', (level) => levels.push(level));
    board.sendSerial('A');
    board.run(0.005);
    // A (0x41) as a frame: start, 1, 0 ×5, 1, 0, stop.
    expect(levels).toEqual(['low', 'high', 'low', 'high', 'low', 'high']);
    expect(board.level('RC7')).toBe('high');
  });

  test('a part that connects RX outweighs the serial monitor, and the USART reads the part', () => {
    const board = pic(ECHO);
    const text = serialText(board);
    board.run(0.001);
    board.drive('RC7', false);
    board.sendSerial('HAL');
    board.run(0.01);
    expect(text()).not.toContain('IBM');
  });

  test('unplugged, as in MPLAB X, nothing holds RX', () => {
    const board = pic(ECHO);
    board.unplugSerial();
    expect(board.level('RC7')).toBe('input');
    // Nothing on it, and no pull-up: 0 V, which PORTC reads as 0.
    expect(board.cpu.read(0x07) & 0x80).toBe(0);
  });
});

describe('I2C', () => {
  /** Records what the program does on the bus, and answers reads with 0x5A. */
  class Recorder implements I2cDevice {
    log: string[] = [];
    connect(read: boolean) {
      this.log.push(read ? 'read' : 'write');
      return true;
    }
    write(byte: number) {
      this.log.push(byte.toString(16));
      return true;
    }
    read() {
      return 0x5a;
    }
    stop() {
      this.log.push('stop');
    }
  }

  /** Waits until the bus is idle: no operation under way and no byte being sent. */
  const idle = (label: string) => `
    ${label}:
      bsf status, rp0
      movf sspcon2, w
      andlw 0x1f
      btfss status, z
      goto ${label}
      btfsc sspstat, 2
      goto ${label}
      bcf status, rp0`;

  // 100 kHz at 4 MHz: SSPADD = 9. Writes 0x12 and 0x34 to the device at 0x27, then reads a byte into 0x20 and stores
  // ACKSTAT from addressing 0x28 in 0x21.
  const PROGRAM = `
      movlw 0x28 ; I2C master
      movwf sspcon
      bsf status, rp0
      movlw 9
      movwf sspadd
      bsf sspcon2, sen
      ${idle('w1')}
      movlw 0x4e
      movwf sspbuf
      ${idle('w2')}
      movlw 0x12
      movwf sspbuf
      ${idle('w3')}
      movlw 0x34
      movwf sspbuf
      ${idle('w4')}
      bsf status, rp0
      bsf sspcon2, rsen
      ${idle('w5')}
      movlw 0x4f
      movwf sspbuf
      ${idle('w6')}
      bsf status, rp0
      bsf sspcon2, rcen
      ${idle('w7')}
      movf sspbuf, w
      movwf 0x20
      bsf status, rp0
      bsf sspcon2, ackdt
      bsf sspcon2, acken
      ${idle('w8')}
      bsf status, rp0
      bsf sspcon2, rsen
      ${idle('w9')}
      movlw 0x50
      movwf sspbuf
      ${idle('w10')}
      bsf status, rp0
      movf sspcon2, w
      bcf status, rp0
      movwf 0x21
      bsf status, rp0
      bsf sspcon2, pen
      ${idle('w11')}
      goto $`;

  test('writes to and reads from a device at its address', () => {
    const board = pic(PROGRAM);
    const device = new Recorder();
    board.addI2cDevice(0x27, device);
    board.run(0.01);
    expect(device.log).toEqual(['write', '12', '34', 'stop', 'read', 'stop']);
    expect(board.cpu.read(0x20)).toBe(0x5a);
    // Nothing answers at 0x28, so ACKSTAT is set.
    expect(board.cpu.read(0x21) & 0x40).toBe(0x40);
  });

  test('takes bus time: 9 clocks of 10 µs a byte at 100 kHz', () => {
    const board = pic(PROGRAM);
    const device = new Recorder();
    const times: number[] = [];
    device.write = () => {
      times.push(board.timeSeconds);
      return true;
    };
    board.addI2cDevice(0x27, device);
    board.run(0.01);
    expect(times).toHaveLength(2);
    expect(times[1] - times[0]).toBeGreaterThan(0.00009);
    expect(times[1] - times[0]).toBeLessThan(0.00011);
  });
});
