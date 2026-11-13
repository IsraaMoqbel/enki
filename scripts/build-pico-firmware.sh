#!/bin/sh
# Builds MicroPython for the Pico with sys.settrace (src/sim/pico/firmware/Dockerfile) and writes its UF2 file to
# src/sim/pico/firmware, then prints its SHA-256 to check against the README's.
set -eu

FIRMWARE="$(dirname "$0")/../src/sim/pico/firmware"
docker build --output "type=local,dest=$FIRMWARE" "$FIRMWARE"
shasum -a 256 "$FIRMWARE/micropython-rpi-pico-v1.29.0-settrace.uf2"
