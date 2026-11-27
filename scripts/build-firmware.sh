#!/bin/sh
# Builds the test firmware in firmware/ with the AVR compiler that ships with the Arduino IDE.
# The compile server builds user programs; these small programs let simulator tests run without it.
set -eu

AVR_BIN="${AVR_BIN:-$HOME/Library/Arduino15/packages/arduino/tools/avr-gcc/7.3.0-atmel3.6.1-arduino7/bin}"
FIRMWARE="$(dirname "$0")/../firmware"

# build <folder> <chip> <clock Hz>
build() {
  cd "$FIRMWARE/$1"
  "$AVR_BIN/avr-gcc" -mmcu="$2" -DF_CPU="$3"UL -Os -o "$1.elf" "$1.c"
  "$AVR_BIN/avr-objcopy" -O ihex -R .eeprom "$1.elf" "$1.hex"
  rm "$1.elf"
  echo "Built firmware/$1/$1.hex"
  cd - > /dev/null
}

build blink atmega328p 16000000
build attiny85-check attiny85 8000000
build leonardo-check atmega32u4 16000000
build timer4-check atmega32u4 16000000
build eeprom-check atmega328p 16000000
build serial-echo atmega328p 16000000
build soft-serial-echo atmega328p 16000000
