#!/bin/sh
# Builds the test firmware in firmware/ with the AVR compiler that ships with the Arduino IDE.
# The compile server (roadmap week 2) replaces this for user programs.
set -eu

AVR_BIN="${AVR_BIN:-$HOME/Library/Arduino15/packages/arduino/tools/avr-gcc/7.3.0-atmel3.6.1-arduino7/bin}"

cd "$(dirname "$0")/../firmware/blink"
"$AVR_BIN/avr-gcc" -mmcu=atmega328p -DF_CPU=16000000UL -Os -o blink.elf blink.c
"$AVR_BIN/avr-objcopy" -O ihex -R .eeprom blink.elf blink.hex
rm blink.elf
echo "Built firmware/blink/blink.hex"
