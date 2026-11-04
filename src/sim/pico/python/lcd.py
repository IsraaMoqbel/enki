# Enki's driver for a 16x2 character LCD (an HD44780), on an I2C backpack or wired to six pins, in 4-bit mode.
#
#   from lcd import LCD
#   lcd = LCD(I2C(0), 0x27)                          # on an I2C backpack (SDA GP4, SCL GP5)
#   lcd = LCD(rs=12, e=11, d4=5, d5=4, d6=3, d7=2)   # or wired to pins
#   lcd.set_cursor(0, 1)                             # column, row
#   lcd.print("Distance:")                           # text or a number
#   lcd.clear()
import time
from machine import Pin

# A backpack's PCF8574 drives the LCD's RS from P0, E from P2, the backlight from P3, and D4-D7 from P4-P7.
_RS = 0x01
_E = 0x04
_BACKLIGHT = 0x08


class LCD:
    def __init__(self, i2c=None, address=0x27, rs=None, e=None, d4=None, d5=None, d6=None, d7=None):
        self.i2c = i2c
        self.address = address
        self.light = _BACKLIGHT
        if i2c is None:
            self.rs = Pin(rs, Pin.OUT)
            self.e = Pin(e, Pin.OUT, value=0)
            self.data = [Pin(n, Pin.OUT) for n in (d4, d5, d6, d7)]
        # Into 4-bit mode as the HD44780's datasheet does (figure 24), then two lines, display on, left to right.
        time.sleep_ms(50)
        for wait in (5, 1, 1):
            self._nibble(0x30, 0)
            time.sleep_ms(wait)
        self._nibble(0x20, 0)
        for command in (0x28, 0x0C, 0x06):
            self._send(command, 0)
        self.clear()

    def clear(self):
        self._send(0x01, 0)
        time.sleep_ms(2)

    def set_cursor(self, column, row):
        self._send(0x80 | (0x40 if row else 0) | column, 0)

    def print(self, value):
        for char in str(value):
            code = ord(char)
            self._send(code if code < 0x80 else 0x3F, _RS)  # the LCD has ASCII; anything else shows as ?

    def backlight(self, on=True):
        self.light = _BACKLIGHT if on else 0
        if self.i2c:
            self.i2c.writeto(self.address, bytes([self.light]))

    def _send(self, value, rs):
        self._nibble(value, rs)
        self._nibble(value << 4, rs)

    # Puts the high four bits of value on D4-D7, with RS, and pulses E, which the LCD acts on as E falls.
    def _nibble(self, value, rs):
        if self.i2c:
            byte = (value & 0xF0) | self.light | rs
            self.i2c.writeto(self.address, bytes([byte | _E, byte]))
        else:
            self.rs.value(rs)
            for bit, pin in enumerate(self.data):
                pin.value(value >> (4 + bit) & 1)
            self.e.value(1)
            self.e.value(0)
        time.sleep_us(50)
