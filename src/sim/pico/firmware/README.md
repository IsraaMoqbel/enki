# The Pico's firmware

What the simulated Raspberry Pi Pico runs. Neither is built here; check a replacement's SHA-256 before using it.

## MicroPython 1.29.0 (`micropython-rpi-pico-v1.29.0.uf2`)

MicroPython's own release for the Raspberry Pi Pico (RPI_PICO), from
https://micropython.org/resources/firmware/RPI_PICO-20260824-v1.29.0.uf2

SHA-256 `e1160e602e277d85920adb5fe741435edccba9ba6ecadc85fdab75252eeff4e9`

MIT licence (`LICENSE-micropython`, MicroPython's LICENSE at tag v1.29.0, which also lists the third-party code its
ports include, such as the Pico SDK and littlefs, BSD-3-Clause).

It keeps its file system in flash from 0xA0000: 352 blocks of 4 KB, LittleFS version 2 (`src/sim/pico/flash.ts`).

## The RP2040's boot ROM, revision B1 (`rp2040-bootrom-b1.bin`)

The chip's 16 KB mask ROM, which MicroPython calls for its floating-point arithmetic, flash writes and memory copies.
Built from https://github.com/raspberrypi/pico-bootrom at 00a4a19114195e20fb817bdfbca1165e157eef37, as rp2040js 1.4.1
gives it (`demo/bootrom.ts`), written out here as 4096 little-endian words.

SHA-256 `90b31e108faedfa6bbcfcc33ba05dac61e645108cfbbdc385f8dafc71fde44ae`

BSD-3-Clause, Raspberry Pi (Trading) Ltd (`LICENSE-rp2040-bootrom`), except its floating-point library
(`bootrom/mufplib.S`, `bootrom/mufplib-double.S`, by Mark Owen), which Raspberry Pi licenses for use on an RP2040 only
and its author also offers under GPLv2. See the roadmap's open risks.
