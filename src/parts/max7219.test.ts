import { expect, test } from 'vitest';
import { Max7219 } from './max7219';

/** Shifts a 16-bit word into the chip, top bit first, and latches it. */
function send(chip: Max7219, address: number, value: number) {
  const word = (address << 8) | value;
  for (let bit = 15; bit >= 0; bit--) chip.shift(((word >> bit) & 1) === 1);
  chip.load();
}

/** The dots lit, as rows of # and . from the top. */
function picture(chip: Max7219): string[] {
  const dots = chip.dots();
  return [0, 1, 2, 3, 4, 5, 6, 7].map((row) =>
    dots
      .slice(row * 8, row * 8 + 8)
      .map((dot) => (dot > 0 ? '#' : '.'))
      .join(''),
  );
}

// Roadmap week 51.
test('rows light once the chip is out of shutdown and scans them, the top bit the left dot', () => {
  const chip = new Max7219();
  send(chip, 0x1, 0b10000001);
  send(chip, 0x8, 0b00011000);
  // It powers up shut down, scanning only row 0.
  expect(chip.dots().every((dot) => dot === 0)).toBe(true);
  send(chip, 0xc, 1);
  expect(picture(chip)).toEqual(['#......#', ...Array(7).fill('........')]);
  send(chip, 0xb, 7);
  expect(picture(chip)[7]).toBe('...##...');
  send(chip, 0xc, 0);
  expect(chip.dots().every((dot) => dot === 0)).toBe(true);
});

test('intensity sets how bright the dots are, and display test lights them all', () => {
  const chip = new Max7219();
  send(chip, 0xc, 1);
  send(chip, 0x1, 0x80);
  expect(chip.dots()[0]).toBe(1 / 32);
  send(chip, 0xa, 15);
  expect(chip.dots()[0]).toBe(31 / 32);
  send(chip, 0xc, 0);
  send(chip, 0xf, 1);
  expect(chip.dots()).toEqual(Array(64).fill(31 / 32));
});

test('a row in decode mode shows a Code B character, and only the last 16 bits shifted count', () => {
  const chip = new Max7219();
  send(chip, 0xc, 1);
  send(chip, 0x9, 0x01);
  // 8 lights segments A–G (bits 6–0); bit 7 is the decimal point.
  send(chip, 0x1, 0x88);
  expect(picture(chip)[0]).toBe('########');
  send(chip, 0x1, 0x01);
  expect(picture(chip)[0]).toBe('..##....');
  // A word for a second chip in a chain passes through: only the last 16 bits land.
  for (let i = 0; i < 16; i++) chip.shift(true);
  send(chip, 0x9, 0);
  send(chip, 0x1, 0x0f);
  expect(picture(chip)[0]).toBe('....####');
});
