import { describe, expect, test } from 'vitest';
import softSerialEchoHex from '../../../firmware/soft-serial-echo/soft-serial-echo.hex?raw';
import { BOARDS, serialPorts } from '../boards';

// Roadmap weeks 65–66: the serial monitor at a SoftwareSerial port's pins. firmware/soft-serial-echo does what
// Arduino's SoftwareSerial does on the Uno's pins 10 (RX) and 11 (TX), at 9600 baud: it sends "ready\n", then echoes.

function uno(monitorBaud: number | null) {
  const board = BOARDS.uno.create(softSerialEchoHex);
  const [port] = serialPorts(BOARDS.uno, [{ name: 'link', tx: '11', rx: '10' }]).filter(({ software }) => software);
  board.addSoftwareSerial!(port.number, { tx: '11', rx: '10' });
  board.setMonitorBaud?.(monitorBaud);
  let text = '';
  board.onSerialOutput((byte) => (text += String.fromCharCode(byte)), port.number);
  return { board, port: port.number, text: () => text };
}

describe('a SoftwareSerial port in the serial monitor', () => {
  test('comes after the board’s own ports, named as the sketch names it', () => {
    const ports = serialPorts(BOARDS.mega, [{ name: 'gps', tx: '11', rx: '10' }]);
    expect(ports.map(({ number, name }) => `${number} ${name}`)).toEqual(['0 Serial', '1 Serial1', '2 Serial2', '3 Serial3', '4 gps']);
  });

  test('the monitor reads what the program sends on TX', () => {
    const { board, text } = uno(9600);
    board.run(0.02);
    expect(text()).toBe('ready\n');
  });

  test('the program’s rate is worked out from TX’s bits', () => {
    const { board, port } = uno(9600);
    board.run(0.02);
    expect(board.serialBaud?.(port)).toBeGreaterThan(9600 * 0.98);
    expect(board.serialBaud?.(port)).toBeLessThan(9600 * 1.02);
  });

  test('what the monitor sends reaches the program on RX', () => {
    const { board, port, text } = uno(9600);
    board.run(0.02);
    // It's half duplex, as SoftwareSerial is, so each byte goes once the echo of the one before has.
    for (const byte of 'abc') {
      board.sendSerial(byte, port);
      board.run(0.003);
    }
    expect(text()).toBe('ready\nabc');
  });

  test('at another rate than the program’s, it reads garbled', () => {
    const { board, text } = uno(4800);
    board.run(0.02);
    expect(text()).not.toContain('ready');
  });

  test('each port has its own rate: Serial’s doesn’t change this one’s, and one for every port does', () => {
    const { board, port, text } = uno(null);
    board.setMonitorBaud?.(4800, 0);
    board.run(0.02);
    expect(text()).toBe('ready\n');
    board.setMonitorBaud?.(4800, port);
    board.sendSerial('x', port);
    board.run(0.005);
    expect(text()).not.toContain('x');
    board.setMonitorBaud?.(9600);
    board.sendSerial('z', port);
    board.run(0.005);
    expect(text().endsWith('z')).toBe(true);
  });
});
