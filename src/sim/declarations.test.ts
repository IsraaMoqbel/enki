import { expect, test } from 'vitest';
import { globalVariables } from './declarations';

test('globals get the types they’re declared with, arrays their sizes, and the compiler’s place', () => {
  const source = `#include <Servo.h>
const int LED = 5;
int count = 0, other;
unsigned long last;
float level;
byte notes[] = {60, 62, 64};
int grid[2][3];
char name[10] = "hi";
static bool on;
volatile long ticks;
Servo pointer;
int *p;
extern int elsewhere;
void setup() { int local; }
`;
  const at = (address: number, size: number) => ({ address, size });
  const symbols = { count: at(0x100, 2), notes: at(0x102, 3), grid: at(0x105, 12), name: at(0x111, 10), on: at(0x11b, 1) };
  expect(globalVariables(source, symbols)).toEqual([
    { name: 'count', type: { kind: 'int', size: 2, signed: true }, location: at(0x100, 2) },
    { name: 'other', type: { kind: 'int', size: 2, signed: true } },
    { name: 'last', type: { kind: 'int', size: 4, signed: false } },
    { name: 'level', type: { kind: 'float', size: 4 } },
    { name: 'notes', type: { kind: 'array', of: { kind: 'int', size: 1, signed: false }, count: 3 }, location: at(0x102, 3) },
    {
      name: 'grid',
      type: { kind: 'array', of: { kind: 'array', of: { kind: 'int', size: 2, signed: true }, count: 3 }, count: 2 },
      location: at(0x105, 12),
    },
    { name: 'name', type: { kind: 'array', of: { kind: 'char' }, count: 10 }, location: at(0x111, 10) },
    { name: 'on', type: { kind: 'bool' }, location: at(0x11b, 1) },
    { name: 'ticks', type: { kind: 'int', size: 4, signed: true } },
    { name: 'pointer', type: { kind: 'other', name: 'Servo' } },
    { name: 'p', type: { kind: 'other', name: 'pointer' } },
  ]);
});

test('a size that doesn’t match the type makes it unreadable, and SDCC’s configuration word isn’t a variable', () => {
  const source = `__code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF;
mystery_t odd;
long count;
`;
  expect(globalVariables(source, { odd: { address: 0x20, size: 3 }, count: { address: 0x24, size: 2 } })).toEqual([
    { name: 'odd', type: { kind: 'other', name: 'mystery_t' }, location: { address: 0x20, size: 3 } },
    { name: 'count', type: { kind: 'other', name: '?' }, location: { address: 0x24, size: 2 } },
  ]);
});
