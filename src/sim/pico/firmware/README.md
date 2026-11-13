# The Pico's firmware

What the simulated Raspberry Pi Pico runs. Check a replacement's SHA-256 before using it.

## MicroPython 1.29.0 with sys.settrace (`micropython-rpi-pico-v1.29.0-settrace.uf2`)

MicroPython 1.29.0 for the Raspberry Pi Pico (RPI_PICO), built by Enki from MicroPython's source release with
`sys.settrace`, which the debugger steps through the Code tab's program with (the roadmap's decision 51). Build it again
with `npm run pico-firmware` (Docker): the `Dockerfile` here pins everything it downloads by SHA-256.

SHA-256 `e38ca941f02d5071f97317b91791e218f5b484351d46b5a6ecbaa1b15f5c33d0`

- Sources: https://micropython.org/resources/source/micropython-1.29.0.tar.xz (SHA-256
  `d925a7c664e79a2bdf3dfcb285ba5e2237041cc35a0bd4ee573b6c5711efeca0`, the same as the tarball on MicroPython's GitHub
  release), which includes its submodules: the Pico SDK 2.3.0, TinyUSB, littlefs and the rest. picotool 2.3.0, which
  the Pico SDK writes UF2 files with, from https://github.com/raspberrypi/picotool/archive/refs/tags/2.3.0.tar.gz
  (SHA-256 `97aaf36800d2317683528cba5762e3d4e7a5de0cba729d28011a6ee94b3b7538`, BSD-3-Clause); it isn't in the firmware.
- Built as MicroPython's own release is (`make BOARD=RPI_PICO`), with `MICROPY_PY_SYS_SETTRACE` and Enki's patch,
  `micropython-settrace.patch`, which changes what MicroPython does only with settrace on:
  - Loops test before their bodies, as in CPython. MicroPython tests a `while` loop, and a `for` over `range()`, after
    the body, and its line numbers only go forward through the bytecode, so the test had the body's last line, and
    settrace never came back to the loop's line. A `for` over `range()` is now an ordinary `for` loop.
  - A call makes a frame object only while a trace function is set. MicroPython makes one, and a code object, on every
    call, each two heap blocks, which its allocator finds room for more slowly the more has been allocated since the
    heap was last collected: after 2,000 calls, each took 36 times as long as on the release. Without a trace function,
    calls now take about 10% longer than on the release, and a turn of a loop up to 25% (a `while` loop's, in chip
    time on the simulator).
- Compiled with Debian bookworm's `gcc-arm-none-eabi` (12.2.1; the release used GCC 16.1.0), and dated as the release
  is (`SOURCE_DATE_EPOCH`, 2026-08-24), so the REPL's banner is the same and building it again gives the same file.

MIT licence (`LICENSE-micropython`, MicroPython's LICENSE at tag v1.29.0, which also lists the third-party code its
ports include, such as the Pico SDK and littlefs, BSD-3-Clause).

It keeps its file system in flash from 0xA0000: 352 blocks of 4 KB, LittleFS version 2 (`src/sim/pico/flash.ts`), as
the release does.

Before roadmap week 56, Enki ran MicroPython's own release,
https://micropython.org/resources/firmware/RPI_PICO-20260824-v1.29.0.uf2 (SHA-256
`e1160e602e277d85920adb5fe741435edccba9ba6ecadc85fdab75252eeff4e9`), which leaves settrace out.

## The RP2040's boot ROM, revision B1 (`rp2040-bootrom-b1.bin`)

The chip's 16 KB mask ROM, which MicroPython calls for its floating-point arithmetic, flash writes and memory copies.
Built from https://github.com/raspberrypi/pico-bootrom at 00a4a19114195e20fb817bdfbca1165e157eef37, as rp2040js 1.4.1
gives it (`demo/bootrom.ts`), written out here as 4096 little-endian words.

SHA-256 `90b31e108faedfa6bbcfcc33ba05dac61e645108cfbbdc385f8dafc71fde44ae`

BSD-3-Clause, Raspberry Pi (Trading) Ltd (`LICENSE-rp2040-bootrom`), except its floating-point library
(`bootrom/mufplib.S`, `bootrom/mufplib-double.S`, by Mark Owen), which Raspberry Pi licenses for use on an RP2040 only
and its author also offers under GPLv2. See the roadmap's open risks.
