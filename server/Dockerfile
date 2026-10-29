# Compile server: turns Arduino sketches into HEX files with arduino-cli.
# Build from the repository root (`npm run server` does this through compose.yaml).
FROM node:24-slim

ARG ARDUINO_CLI_VERSION=1.5.1
ARG ARDUINO_AVR_VERSION=1.8.8
# Libraries the parts need. Sketches can only use libraries installed here (Wire comes with the AVR core).
ARG LIBRARIES="Servo@1.3.0|LiquidCrystal I2C@1.1.2"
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
 && IFS='|' && for library in $LIBRARIES; do arduino-cli lib install "$library" || exit 1; done \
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
 && for fqbn in arduino:avr:uno arduino:avr:nano:cpu=atmega328 arduino:avr:mega:cpu=atmega2560 \
      ATTinyCore:avr:attinyx5:chip=85,clock=8internal; do \
      arduino-cli compile --fqbn "$fqbn" /tmp/warmup/warmup || exit 1; \
    done \
 && rm -rf /tmp/warmup

WORKDIR /app
COPY shared shared
COPY server server
EXPOSE 3001
CMD ["node", "server/index.ts"]
