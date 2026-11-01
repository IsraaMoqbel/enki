# Enki

Browser-based simulator for Arduino boards and microcontrollers (AVR and PIC), programmed with flowcharts. The plan, decisions, current week and known gaps are in `docs/ROADMAP.md`; read it before starting new work.

## Stack

- TypeScript everywhere we write code; React 19 + Vite for the app; Vitest for tests.
- `avr8js` simulates AVR chips. `@wokwi/elements` provides the board and part visuals (web components).
- CodeMirror 6 is the code editor.
- The compile server is plain Node (no framework, no runtime dependencies) running arduino-cli in Docker, and SDCC (built from source with only its PIC14 port) with gputils for PIC chips.
- The PIC simulator will be our own TypeScript code (do not use or port gpsim: GPL).

## Layout

- `src/sim/board.ts` — the `Board` interface every chip implements; parts and the serial monitor only ever talk to this.
- `src/sim/avr/` — AVR boards on avr8js: `chips.ts` (ATmega328P, ATmega2560 configs), `avrBoard.ts` (with avr8js's USART for Serial).
- `src/sim/pic/` — the PIC simulator: `picCpu.ts` (the PIC16 CPU, SLEEP and watchdog resets), `chips.ts` (the PIC16F877A's register map, ports and analog pins), `picBoard.ts` (the `Board` for a PIC chip: CPU plus peripherals, run by a crystal frequency), the peripherals `picPorts.ts` (ports, RB0/INT and PORTB change interrupts), `timer0.ts` (Timer0 and the watchdog, which share a prescaler), `timer1.ts`, `timer2.ts`, `adc.ts`, `ccp.ts` (capture, compare, PWM), `usart.ts` (serial port) and `mssp.ts` (I2C controller), `picHex.ts` (reading and writing HEX files), `testAssembler.ts` (a small assembler for tests) with `testBoard.ts` (helpers for tests that run assembly on a board), and `comparison/` (programs checked against MPLAB X's simulator, whose results are in `firmware/pic-comparison/mplab.json`).
- `src/sim/pic18/` — the PIC18 simulator: `pic18Cpu.ts` (the CPU: standard instruction set, access bank, FSRs, return stack, table reads, interrupt priorities), `chips.ts` (the PIC18F4550's memory map and configuration bytes), `pic18Hex.ts` (HEX files with byte addresses, ID locations and configuration bytes), `testAssembler.ts` (MPASM-style, checked against gpasm's encodings) and `comparison/` (programs checked against MPLAB X, results in `firmware/pic18-comparison/mplab.json`). Peripherals attach as they do on the PIC16.
- `src/sim/boards.ts` — the boards users pick (Uno, Nano, Mega, bare ATmega328P, bare ATtiny85, the PICs) with their pin tables and serial port pins, and `samePin` for moving pins between boards by Arduino number.
- `src/ChipView.tsx` — draws a bare chip as a DIP package with each pin's level; `BoardView.tsx` picks it or a Wokwi board.
- `src/sim/circuit.ts` — a board plus connected parts; `useCircuit.ts` runs one in real time for React.
- `src/sim/flowchartDebugger.ts` — pause, step, breakpoints and the variable watch, for flowcharts compiled with `generateArduino(…, { debug: true })` or `generatePic(…, { debug: true })`. It relies on `Board.onBlock` and `Board.readMemory`; a PIC reports blocks at three unimplemented registers (`PicChip.debugPort`), which `PicBoard` hooks.
- `src/parts/` — one file per part's behavior (`basic.ts` holds LED, button, potentiometer, buzzer), the registry and pin helpers (`partTypes.ts`), the LCD controller (`hd44780.ts`), and the part cards in the UI (`PartCard.tsx`).
- `src/examples/examples.ts` — the examples in the app's Example menu, each with the boards it runs on; `exampleOn` puts one on a board as the app opens it, and the server tests run each on every board it lists. It also has the PIC starter program and header (`picStarter`, `picHeader`).
- `src/project.ts` — a project as JSON for Save, Open and Share links, and the strict reader for files and links from anyone; `src/ProjectMenu.tsx` is its buttons. `src/SerialMonitor.tsx` shows what the program sends and sends it text.
- `src/editor/` — the CodeMirror editor component.
- `src/flowchart/` — the flowchart: `model.ts` (the program tree and pure functions that edit it), `expression.ts` (parser for what users type in blocks), `validate.ts` (problems shown on blocks, and the compiler's errors placed on blocks by `GeneratedCode.lineOwners`), `partCode.ts` (each part's actions, readings and Arduino code), `codegen.ts` (the generator, and its Arduino dialect: flowchart → Arduino sketch), `picCodegen.ts` and `picPartCode.ts` (the PIC dialect: flowchart → C with Enki's library, and the problems only a PIC has), and the editor UI (`FlowchartEditor.tsx`, `blocks.tsx`, `useBlockDrag.ts`, `flowchart.css`). The editor's React context lives in `editorContext.ts` so hot reloading `blocks.tsx` doesn't break it.
- `server/` — compile server (`index.ts` HTTP, `compile.ts` arduino-cli and SDCC) and its `Dockerfile`; `pic/` holds Enki's own PIC files for SDCC (the register header, `delay.h` and the library's `enki.h` in `include/`; the library's sources in `lib/`, one feature a file, built into an archive once per server, with `ENKI_HAS_*` guards for what the PIC16F84A lacks; and per chip `registers-<chip>.c`, gputils equates `p<chip>.inc` and linker script `<chip>.lkr`).
- `shared/` — types used by both the app and the server (the compile API, board ids).
- `firmware/` — test programs and their compiled `.hex` files (committed, so tests run without a compiler).

## Commands

- `npm run server` — build and start the compile server in Docker (port 3001, localhost only)
- `npm run dev` — dev server on http://localhost:5173; it proxies `/api` to the compile server
- `npm test` — tests. `server/server.test.ts` (real sketches compiled and run on every board) runs only while the compile server is up; it is skipped otherwise.
- `npm run typecheck` — checks the app (`tsconfig.json`) and the server (`tsconfig.node.json`)
- `npm run build`, `npm run firmware`
- `npm run pic-registers` — writes each PIC's register header, `registers-<chip>.c` and gputils equates in `server/pic` from the tables in `src/sim/pic/registers.ts`.
- `npm run pic-comparison` — runs the PIC comparison programs in MPLAB X's simulator (needs MPLAB X installed) and records how each ends, the PIC16F877A's in `firmware/pic-comparison/mplab.json` and the PIC18F4550's in `firmware/pic18-comparison/mplab.json`. `npm run pic-comparison -- pic18` (or `pic16`) runs one family, in about 3 minutes. Run it after changing a comparison program; the tests then check Enki against those files.

## Adding things

- **A PIC board:** add its id to `BOARD_IDS` and its crystal to `PIC_CLOCK_HZ` (`shared/compileApi.ts`); its processor and memory to `PIC_PROCESSOR` and `PIC_MEMORY` in `server/compile.ts` and the warm-up in `server/Dockerfile`; its register table to `src/sim/pic/registers.ts` and its config settings to `CHIPS` in `scripts/pic-registers.ts`, then run `npm run pic-registers`; a linker script `server/pic/<chip>.lkr` (SDCC puts its 16-byte shared stack where the chip's shared RAM starts); its chip, with a `debugPort` of three unimplemented addresses, to `src/sim/pic/chips.ts`; its header and config to `CHIPS` in `src/flowchart/picCodegen.ts` and `picStarter`; and its model (`language: 'c'`, a DIP package) to `src/sim/boards.ts`. If its BANKSEL takes a different number of instructions, measure `delay_ms.c`'s fixed cycles for it; the server's delay test checks them.
- **A board:** add its id to `BOARD_IDS` (`shared/compileApi.ts`), its model and pin table to `src/sim/boards.ts` (bare chips: pins named by port with the core's `code` and `analogCode`, and a `chip` package for the picture; `serial` pins if the simulator reads its serial port), its FQBN to `server/compile.ts` and the warm-up list in `server/Dockerfile`, and its picture to `src/BoardView.tsx`. A new chip also needs its config in `src/sim/avr/chips.ts`, including `gpior` for the debugger and `usart` for Serial (its interrupt vectors from avr-libc). The cross-board tests then cover it; skip the ones it hasn't the pins for, as the ATtiny85 does.
- **Test firmware** for the simulator (no Arduino core) goes in `firmware/<name>/<name>.c`, built by `scripts/build-firmware.sh`.
- **A part:** add its kind to `PartKind` (`src/parts/types.ts`), its behavior in its own file under `src/parts/` registered in `PART_TYPES` (with a `baseName` for new parts' names), its flowchart actions, readings and code to `PART_CODE` in `src/flowchart/partCode.ts`, its visual to `PartCard.tsx`, and register its Wokwi component in `src/wokwi-elements.ts` with JSX types in `src/wokwi-jsx.d.ts`, and its C for the PIC to `PIC_PART_CODE` in `src/flowchart/picPartCode.ts` (with a function in Enki's PIC library, `server/pic/lib`, if it needs one). Add a part block to the "every kind of part block" test in `server/server.test.ts`. A part declares its own pins, an optional live `value` (knob position, distance) and optional `variants` (common anode/cathode, I2C address). Parts that need precise timing use `board.after`; I2C parts use `board.addI2cDevice`.
- **An Arduino library:** add it with an exact version to `LIBRARIES` in `server/Dockerfile`, then rebuild with `npm run server`.
- **A flowchart block:** add its type to `Block` in `src/flowchart/model.ts` (with `newBlock`, `childLists` and `mapLists` if it holds other blocks), its checks to `validate.ts`, its code to `generate` in `codegen.ts` (through the `Dialect` if the two languages write it differently), its expressions to `expressionsOf`, its name, summary and fields to `blocks.tsx`, and its fields to `readBlock` in `src/project.ts`, which reads saved projects.
- **An example:** add it to `EXAMPLES` in `src/examples/examples.ts` with the boards it runs on and its parts on the first one's pins (a flowchart example's Code tab is made from its flowchart; a code example's version for the other family shares its id), and a test in `server/server.test.ts` that checks what it shows, run on each of its boards with `runIf(EXAMPLE.boards.includes(boardId))`. `examples.test.ts` checks every board keeps at least three.
- Take chip register addresses and vector numbers from avr-libc's headers (`iom328p.h`, `iomxx0_1.h`) and pin tables from the Arduino core's `variants/*/pins_arduino.h`, not from memory.
- For PIC chips, take register addresses, bit masks and reset values from Microchip's device files in MPLAB X (`/Applications/microchip/mplabx/v*/packs/Microchip/PIC16Fxxx_DFP/*/edc/PIC16F877A.PIC` and `xc8/pic/include/proc/pic16f877a.inc`; the PIC18F4550's are in `PIC18Fxxxx_DFP`), and check timing against MPLAB X with a comparison program. Where MPLAB X and the datasheet disagree, follow the datasheet and give the program an `mplabDiffers` reason.

## Conventions

- Node runs the server's TypeScript directly (type stripping), so server code imports with `.ts` extensions, uses `import type` for types, and avoids TypeScript-only syntax such as enums and constructor parameter properties (`erasableSyntaxOnly`). This also applies to `src/sim/` and `src/parts/`, which the server tests import. App code under `src/` imports without extensions.
- Simulation tests assert on chip time (`board.timeSeconds`), never wall-clock time.
- Every roadmap week ends with its "Done when" check passing; mark it ✅ in `docs/ROADMAP.md`.
- In Enki's PIC library (`server/pic/lib`), every SDCC routine a program links takes RAM of its own: the float multiply 70 bytes with what it calls, the long multiply 26. Where it's cheap, add, subtract or count instead (`hundredths.c`, `delay.c`), and check a change with a flowchart near the RAM limit, such as the Print test that divides and prints decimals.
- No Microchip files go into the repository or the compile server's image: not SDCC's non-free PIC headers, gputils' header or linker scripts, nor anything from XC8 or MPLAB X. Reading MPLAB X's device files to check facts is fine.
