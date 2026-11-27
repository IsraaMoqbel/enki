import { describe, expect, test } from 'vitest';
import serialEchoHex from '../../../firmware/serial-echo/serial-echo.hex?raw';
import type { PinLevel } from '../board';
import { BOARDS } from '../boards';
import { Circuit } from '../circuit';
import { frameBits } from '../uart';

// Roadmap week 64: the serial monitor holds a USART's RX pin high, and sends there a bit at a time, which parts on the
// pin see and the USART reads. firmware/serial-echo echoes what the Uno's USART reads from pin 0.

function uno() {
  const board = BOARDS.uno.create(serialEchoHex);
  board.setMonitorBaud?.(9600);
  let echoed = '';
  board.onSerialOutput((byte) => (echoed += String.fromCharCode(byte)));
  const changes: { time: number; level: PinLevel }[] = [];
  board.watch('0', (level) => changes.push({ time: board.timeSeconds, level }));
  return { board, changes, echoed: () => echoed };
}

describe('the serial monitor at a USART’s RX pin', () => {
  test('holds it high while it isn’t sending, before and after the program turns the receiver on', () => {
    const board = BOARDS.uno.create(serialEchoHex);
    expect(board.level('0')).toBe('high');
    board.run(0.01);
    expect(board.level('0')).toBe('high');
  });

  test('puts each bit it sends on the pin, at its rate, and the pin goes high again after it', () => {
    const { board, changes } = uno();
    board.run(0.001);
    const start = board.timeSeconds;
    board.sendSerial('A');
    board.run(0.002);
    // A's frame: a start bit, 0x41's bits lowest first, a stop bit, each 1/9600 s.
    const bits = frameBits(0x41);
    const expected = bits.flatMap((high, i) => (i === 0 || high !== bits[i - 1] ? [{ bit: i, high }] : []));
    expect(changes.map(({ level }) => level)).toEqual(expected.map(({ high }) => (high ? 'high' : 'low')));
    changes.forEach(({ time }, i) => expect(time - start).toBeCloseTo(expected[i].bit / 9600, 5));
    expect(board.level('0')).toBe('high');
  });

  test('is read by the USART from the pin, so the program gets what’s sent', () => {
    const { board, echoed } = uno();
    board.run(0.001);
    board.sendSerial('hi');
    board.run(0.01);
    expect(echoed()).toBe('hi');
  });

  test('is outweighed by a part that connects the pin, as the Uno’s USB-serial chip sends through 1 kΩ', () => {
    const { board, echoed } = uno();
    board.run(0.001);
    board.drive('0', false);
    // An input a part connects shows as an input, as a pressed button's pin does.
    expect(board.level('0')).toBe('input');
    board.sendSerial('hi');
    board.run(0.01);
    expect(echoed()).not.toContain('hi');
    board.drive('0', null);
    expect(board.level('0')).toBe('high');
  });

  test('an LED on pin 0 is lit while the line idles, and dims as the monitor sends a line', () => {
    const board = BOARDS.uno.create(serialEchoHex);
    board.setMonitorBaud?.(9600);
    const circuit = new Circuit(board, [{ id: 'led', kind: 'led', name: 'led1', pins: { pin: '0' } }]);
    const brightness = () => circuit.readOutputs().get('led');
    board.run(0.005);
    expect(brightness()).toBe(1);
    board.sendSerial('Hello, Uno');
    board.run(0.01);
    // Each byte's frame is low for its start bit and its 0 bits.
    expect(brightness()).toBeGreaterThan(0.3);
    expect(brightness()).not.toBe(1);
    // The line's 10 frames take 10.4 ms, so the next window has its end.
    board.run(0.01);
    brightness();
    board.run(0.01);
    expect(brightness()).toBe(1);
    circuit.disconnect();
  });

  test('holds the bare ATmega328P’s RX high too, as a USB-serial adapter wired to it does', () => {
    const board = BOARDS.atmega328p.create(serialEchoHex);
    board.setMonitorBaud?.(9600);
    let echoed = '';
    board.onSerialOutput((byte) => (echoed += String.fromCharCode(byte)));
    expect(board.level('PD0')).toBe('high');
    board.run(0.001);
    board.sendSerial('ok');
    board.run(0.01);
    expect(echoed).toBe('ok');
  });
});
