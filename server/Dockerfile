# Compile server: turns Arduino sketches into HEX files with arduino-cli, and C programs for PIC chips with SDCC.
# Build from the repository root (`npm run server` does this through compose.yaml).

# SDCC, built from source: Debian's package leaves out the PIC ports. Only the two PIC ports are built: PIC14 (mid-range
# PICs such as the PIC16F877A) and PIC16 (the PIC18 family). SDCC's "non-free" PIC headers and libraries come from
# Microchip files licensed only for use with Microchip devices, so nothing in the image is built from them:
# --disable-non-free leaves them out of the PIC14 port's libraries, and of the PIC16 port's libraries only libsdcc
# (arithmetic, from SDCC's own sources) is built, as the others compile against those headers. Enki's own register
# headers, start-up code and runtime are in server/pic. Enki's fixes to SDCC's code generators (server/sdcc, each patch
# saying what it fixes) are applied to its source first; a patch that no longer applies stops the build.
FROM node:24-slim AS sdcc
ARG SDCC_VERSION=4.5.0
ARG SDCC_SHA256=d5030437fb436bb1d93a8dbdbfb46baaa60613318f4fb3f5871d72815d1eed80
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl bzip2 patch build-essential bison flex \
      libboost-dev zlib1g-dev texinfo gputils \
 && rm -rf /var/lib/apt/lists/*
COPY server/sdcc/ /tmp/sdcc-patches/
RUN set -eu; \
    cd /tmp; \
    curl -fsSL -o sdcc.tar.bz2 "https://sourceforge.net/projects/sdcc/files/sdcc/${SDCC_VERSION}/sdcc-src-${SDCC_VERSION}.tar.bz2/download"; \
    echo "${SDCC_SHA256}  sdcc.tar.bz2" | sha256sum -c -; \
    tar -xjf sdcc.tar.bz2; \
    cd "sdcc-${SDCC_VERSION}"; \
    for fix in /tmp/sdcc-patches/*.patch; do patch --batch -p1 < "$fix"; done; \
    sed -i 's/^SUBDIRS = .*/SUBDIRS = libsdcc/' device/lib/pic16/Makefile.in; \
    ports=""; \
    for port in mcs51 z80 z180 r2k r2ka r3ka sm83 tlcs90 ez80_z80 z80n r800 ds390 ds400 hc08 s08 stm8 pdk13 pdk14 \
      pdk15 mos6502 mos65c02 f8; do ports="$ports --disable-$port-port"; done; \
    ./configure --prefix=/opt/sdcc $ports --disable-non-free --disable-ucsim --disable-sdcdb; \
    make -j"$(nproc)"; \
    make install; \
    test "$(ls /opt/sdcc/share/sdcc/lib/pic16)" = libsdcc.lib

FROM node:24-slim

ARG ARDUINO_CLI_VERSION=1.5.1
ARG ARDUINO_AVR_VERSION=1.8.8
# Libraries from Arduino's Library Manager: those the parts need, others for them and for timing, and the Leonardo's
# Keyboard and Mouse. Sketches can only use libraries installed here and those that come with the AVR core (Wire, SPI,
# SoftwareSerial, EEPROM and HID). The same as LIBRARIES in shared/libraries.ts, which the app lists (a test checks).
# Each is installed without its dependencies, which would come at their latest versions; none of these has any. Those
# added in roadmap week 49 are MIT, BSD-3 or CC-BY (TimerOne) licensed, which let them be in an image others may
# publish. NewPing, the best known library for the ultrasonic sensor, isn't here: its licence allows using it only as
# it is. LedControl, for the LED matrix (week 51), is MIT licensed.
ARG LIBRARIES="Servo@1.3.0|LiquidCrystal@1.0.7|LiquidCrystal I2C@1.1.2|Ultrasonic@3.0.0|Bounce2@2.71.0|ezButton@1.0.6|SevSeg@3.7.0|LedControl@1.0.6|TimerOne@1.1.1|elapsedMillis@1.0.6|Keyboard@1.0.7|Mouse@1.0.1"
# ATTinyCore, the Arduino core for the ATtiny85. Its usual package index (drazzy.com) has an expired HTTPS
# certificate, so the release comes from GitHub instead, checked against this SHA-256.
ARG ATTINYCORE_VERSION=1.5.2
ARG ATTINYCORE_SHA256=e3b94d9fc5776e1fdcb48c4fe045fa89a268f35758bc54ed63fabbd66ef5d36d
ARG TARGETARCH

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

RUN set -eu; \
    case "$TARGETARCH" in amd64) arch=64bit ;; arm64) arch=ARM64 ;; *) echo "Unsupported architecture: $TARGETARCH" >&2; exit 1 ;; esac; \
    file="arduino-cli_${ARDUINO_CLI_VERSION}_Linux_${arch}.tar.gz"; \
    base="https://github.com/arduino/arduino-cli/releases/download/v${ARDUINO_CLI_VERSION}"; \
    cd /tmp; \
    curl -fsSLO "$base/$file"; \
    curl -fsSL "$base/${ARDUINO_CLI_VERSION}-checksums.txt" | grep " $file\$" | sha256sum -c -; \
    tar -xzf "$file" -C /usr/local/bin arduino-cli; \
    rm "$file"

# Boards and tools are installed as root, so the server (running as "node") can use but not change them.
ENV ARDUINO_DIRECTORIES_DATA=/opt/arduino/data \
    ARDUINO_DIRECTORIES_USER=/opt/arduino/user \
    ARDUINO_BUILD_CACHE_PATH=/opt/arduino/cache
RUN arduino-cli core update-index \
 && arduino-cli core install "arduino:avr@${ARDUINO_AVR_VERSION}" \
 && arduino-cli lib update-index \
 && IFS='|' && for library in $LIBRARIES; do arduino-cli lib install --no-deps "$library" || exit 1; done \
 && ln -s /opt/arduino/data/packages/arduino/tools/avr-gcc/*/bin/avr-nm /usr/local/bin/avr-nm \
 && mkdir -p /opt/arduino/cache \
 && chown node:node /opt/arduino/cache

# A core placed in hardware/<vendor>/<architecture> is found without a package index, and uses the AVR compiler
# installed above. FQBN: ATTinyCore:avr:attinyx5:…
RUN set -eu; \
    cd /tmp; \
    curl -fsSL -o attinycore.tar.gz "https://github.com/SpenceKonde/ATTinyCore/archive/refs/tags/${ATTINYCORE_VERSION}.tar.gz"; \
    echo "${ATTINYCORE_SHA256}  attinycore.tar.gz" | sha256sum -c -; \
    tar -xzf attinycore.tar.gz; \
    mkdir -p /opt/arduino/user/hardware/ATTinyCore; \
    mv "ATTinyCore-${ATTINYCORE_VERSION}/avr" /opt/arduino/user/hardware/ATTinyCore/avr; \
    rm -rf "ATTinyCore-${ATTINYCORE_VERSION}" attinycore.tar.gz; \
    # After each build the core chmods its own helper scripts, which the unprivileged server can't do, then writes a \
    # disassembly listing we don't use. platform.local.txt overrides those steps with "true", which does nothing. \
    for hook in 1 2 3 4 5; do echo "recipe.hooks.savehex.presavehex.$hook.pattern.linux=true"; done \
      > /opt/arduino/user/hardware/ATTinyCore/avr/platform.local.txt

USER node

# Compile once per board while building the image, so each Arduino core is already cached for the first real compile.
# Keep this list in step with FQBN in compile.ts.
RUN mkdir -p /tmp/warmup/warmup \
 && printf 'void setup() {}\nvoid loop() {}\n' > /tmp/warmup/warmup/warmup.ino \
 && for fqbn in arduino:avr:uno arduino:avr:nano:cpu=atmega328 arduino:avr:mega:cpu=atmega2560 arduino:avr:leonardo \
      arduino:avr:pro:cpu=8MHzatmega328 ATTinyCore:avr:attinyx5:chip=85,clock=8internal; do \
      arduino-cli compile --fqbn "$fqbn" /tmp/warmup/warmup || exit 1; \
    done \
 && rm -rf /tmp/warmup

# PIC tools: SDCC from the first stage, and gputils to assemble and link its output. gputils' header and linker script
# folders hold files marked as Microchip's, so they're removed; server/pic has Enki's own equates and linker script.
# avr-objdump reads a sketch's line table for the debugger.
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends gputils \
 && rm -rf /var/lib/apt/lists/* /usr/share/gputils/header /usr/share/gputils/lkr \
 && ln -s /opt/arduino/data/packages/arduino/tools/avr-gcc/*/bin/avr-objdump /usr/local/bin/avr-objdump
COPY --from=sdcc /opt/sdcc /opt/sdcc
ENV PATH=/opt/sdcc/bin:$PATH
USER node

WORKDIR /app
COPY shared shared
COPY server server
# Compile a PIC program with Enki's library once per chip, so a broken toolchain or library stops the build, not a user.
RUN node -e "import('./server/compile.ts').then(async ({ compileSketch }) => { \
      const source = '#include <enki.h>\\nvoid main(void) { enki_start(); delay(1); }\\n'; \
      for (const board of ['pic16f877a', 'pic16f84a', 'pic18f4550']) { \
        const result = await compileSketch(source, board); \
        if (!result.ok) { console.error(board, result.output); process.exit(1); } } })"
EXPOSE 3001
# The container runs read-only, with /tmp in memory (compose.yaml). arduino-cli writes to its build cache, so the one
# warmed above is copied there first.
CMD ["sh", "-c", "cp -R /opt/arduino/cache /tmp/arduino-cache && ARDUINO_BUILD_CACHE_PATH=/tmp/arduino-cache exec node server/index.ts"]
