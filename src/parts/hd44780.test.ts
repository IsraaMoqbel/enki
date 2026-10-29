import { describe, expect, test } from 'vitest';
import { Hd44780, type LcdScreen } from './hd44780';

/** Sends a byte the way Arduino libraries do in 4-bit mode: high nibble, then low nibble. */
function send(lcd: Hd44780, rs: boolean, byte: number) {
  lcd.latch(rs, byte & 0xf0);
  lcd.latch(rs, (byte << 4) & 0xf0);
}

/** LiquidCrystal's start-up: three 8-bit function sets, switch to 4-bit, then 2 lines, display on, clear, entry mode. */
function startUp() {
  const lcd = new Hd44780();
  for (let i = 0; i < 3; i++) lcd.latch(false, 0x30);
  lcd.latch(false, 0x20);
  for (const instruction of [0x28, 0x0c, 0x01, 0x06]) send(lcd, false, instruction);
  return lcd;
}

function print(lcd: Hd44780, text: string) {
  for (const char of text) send(lcd, true, char.charCodeAt(0));
}

function rows(screen: LcdScreen): string[] {
  const text = String.fromCharCode(...screen.characters);
  return [text.slice(0, 16), text.slice(16)];
}

describe('Hd44780', () => {
  test('shows printed text on both lines', () => {
    const lcd = startUp();
    print(lcd, 'Distance:');
    send(lcd, false, 0x80 | 0x40); // setCursor(0, 1)
    print(lcd, '120 cm');

    expect(rows(lcd.screen(true))).toEqual(['Distance:       ', '120 cm          ']);
  });

  test('shows nothing until the display is switched on', () => {
    const lcd = new Hd44780();
    for (let i = 0; i < 3; i++) lcd.latch(false, 0x30);
    lcd.latch(false, 0x20);
    print(lcd, 'Hi');
    expect(rows(lcd.screen(true))).toEqual([' '.repeat(16), ' '.repeat(16)]);
  });

  test('clear empties the screen and returns home', () => {
    const lcd = startUp();
    print(lcd, 'Old text');
    send(lcd, false, 0x01);
    print(lcd, 'New');
    expect(rows(lcd.screen(true))[0]).toBe('New             ');
  });

  test('scrolling left shifts the whole display', () => {
    const lcd = startUp();
    print(lcd, 'ABC');
    send(lcd, false, 0x18); // scrollDisplayLeft
    expect(rows(lcd.screen(true))[0]).toBe('BC              ');
  });

  test('stores custom characters and shows the cursor where text goes next', () => {
    const lcd = startUp();
    send(lcd, false, 0x40 | (1 << 3)); // createChar(1, …): CGRAM address of character 1
    for (const row of [0x0a, 0x1f, 0x1f, 0x0e, 0x04, 0, 0, 0]) send(lcd, true, row);
    send(lcd, false, 0x80 | 0x45); // setCursor(5, 1)
    send(lcd, false, 0x0e); // display on, cursor on

    const screen = lcd.screen(true);
    expect([...screen.customCharacters.slice(8, 13)]).toEqual([0x0a, 0x1f, 0x1f, 0x0e, 0x04]);
    expect(screen.cursor).toEqual({ x: 5, y: 1, underline: true, blink: false });
  });
});
