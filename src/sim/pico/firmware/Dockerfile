# MicroPython 1.29.0 for the Raspberry Pi Pico (RPI_PICO), as its own release but with sys.settrace, which the debugger
# steps through typed code with (docs/ROADMAP.md, decision 51). Build it with `npm run pico-firmware`, which writes
# the UF2 file beside this one; the README says what's in it and its SHA-256.
#
# The sources are pinned by SHA-256: MicroPython's release tarball, which includes its submodules (the Pico SDK 2.3.0,
# TinyUSB, littlefs and the rest), and picotool, which the Pico SDK writes UF2 files with and would otherwise fetch
# from git unpinned. The compiler is Debian's, as MicroPython's own CI uses Ubuntu's. A patch of Enki's own changes
# what MicroPython does with sys.settrace on (micropython-settrace.patch; see below).
FROM debian:bookworm-slim@sha256:734a72b3d6142a71993b4bc580ca01d8ca687f77a2c422d96a961d3376b179bc AS build
ARG MICROPYTHON_VERSION=1.29.0
ARG MICROPYTHON_SHA256=d925a7c664e79a2bdf3dfcb285ba5e2237041cc35a0bd4ee573b6c5711efeca0
ARG PICOTOOL_VERSION=2.3.0
ARG PICOTOOL_SHA256=97aaf36800d2317683528cba5762e3d4e7a5de0cba729d28011a6ee94b3b7538
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils patch make cmake gcc g++ python3 \
      gcc-arm-none-eabi libnewlib-arm-none-eabi libstdc++-arm-none-eabi-newlib \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /build
RUN set -eu; \
    curl -fsSL -o micropython.tar.xz \
      "https://micropython.org/resources/source/micropython-${MICROPYTHON_VERSION}.tar.xz"; \
    echo "${MICROPYTHON_SHA256}  micropython.tar.xz" | sha256sum -c -; \
    tar -xJf micropython.tar.xz; \
    rm micropython.tar.xz; \
    mv "micropython-${MICROPYTHON_VERSION}" micropython
# picotool, built against the Pico SDK in MicroPython's tarball, without USB (only its UF2 conversion is used), and
# installed where the Pico SDK finds it.
RUN set -eu; \
    curl -fsSL -o picotool.tar.gz \
      "https://github.com/raspberrypi/picotool/archive/refs/tags/${PICOTOOL_VERSION}.tar.gz"; \
    echo "${PICOTOOL_SHA256}  picotool.tar.gz" | sha256sum -c -; \
    tar -xzf picotool.tar.gz; \
    rm picotool.tar.gz; \
    cmake -S "picotool-${PICOTOOL_VERSION}" -B picotool-build -DPICO_SDK_PATH=/build/micropython/lib/pico-sdk \
      -DPICOTOOL_NO_LIBUSB=1; \
    make -C picotool-build -j"$(nproc)" install
# MicroPython's own build for the Pico, with sys.settrace (MICROPY_PY_SYS_SETTRACE, which brings the metadata it
# needs, MICROPY_PERSISTENT_CODE_SAVE), patched so that with it on, loops test before their bodies, so settrace reports
# a loop's line on each turn, and calls make frame objects only while a trace function is set, so a program that isn't
# traced runs as fast as on the release. Nothing else differs from the release, which is dated the day it came out
# (SOURCE_DATE_EPOCH, 2026-08-24), as ours is too, so building it again gives the same file.
COPY micropython-settrace.patch /build/
ENV SOURCE_DATE_EPOCH=1787529600
RUN set -eu; \
    patch -p1 -d micropython < micropython-settrace.patch; \
    make -C micropython/mpy-cross -j"$(nproc)"; \
    make -C micropython/ports/rp2 -j"$(nproc)" BOARD=RPI_PICO CFLAGS_EXTRA=-DMICROPY_PY_SYS_SETTRACE=1; \
    cp micropython/ports/rp2/build-RPI_PICO/firmware.uf2 /build/firmware.uf2

FROM scratch
COPY --from=build /build/firmware.uf2 /micropython-rpi-pico-v1.29.0-settrace.uf2
