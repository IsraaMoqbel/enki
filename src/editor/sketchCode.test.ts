import { expect, test } from 'vitest';
import { BOARDS } from '../sim/boards';
import { softwarePorts } from './sketchCode';

test('a SoftwareSerial port’s pins are read from the sketch: RX first, then TX', () => {
  const sketch = '#include <SoftwareSerial.h>\nSoftwareSerial link(10, 11);\nvoid setup() { link.begin(9600); }';
  expect(softwarePorts(sketch, [], BOARDS.uno)).toEqual([{ name: 'link', rx: '10', tx: '11' }]);
});

test('pins as names for numbers, braces, an assignment, and a port in a file of the user’s own', () => {
  const sketch = [
    '#define GPS_RX 4',
    'const byte gpsTx = 5;',
    'SoftwareSerial gps(GPS_RX, gpsTx);',
    'SoftwareSerial radio{A0, A1};',
    'SoftwareSerial bt = SoftwareSerial(2, 3, false);',
  ].join('\n');
  const files = [{ name: 'lcd.h', text: 'SoftwareSerial screen(8, 9);' }];
  expect(softwarePorts(sketch, files, BOARDS.uno)).toEqual([
    { name: 'gps', rx: '4', tx: '5' },
    { name: 'radio', rx: 'A0', tx: 'A1' },
    { name: 'bt', rx: '2', tx: '3' },
    { name: 'screen', rx: '8', tx: '9' },
  ]);
});

test('ports in comments, with pins worked out as the sketch runs, or not on the board, are left out', () => {
  const sketch = [
    '// SoftwareSerial old(2, 3);',
    'int pins[] = {6, 7};',
    'SoftwareSerial moving(pins[0], pins[1]);',
    'SoftwareSerial far(70, 71);',
  ].join('\n');
  expect(softwarePorts(sketch, [], BOARDS.uno)).toEqual([]);
});

test('bare chips name their pins by port, and PICs and the Pico have none', () => {
  expect(softwarePorts('SoftwareSerial s(8, 9);', [], BOARDS.atmega328p)).toEqual([{ name: 's', rx: 'PB0', tx: 'PB1' }]);
  expect(softwarePorts('SoftwareSerial s(8, 9);', [], BOARDS.pic16f877a)).toEqual([]);
  expect(softwarePorts('SoftwareSerial s(8, 9);', [], BOARDS.pico)).toEqual([]);
});
