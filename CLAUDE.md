# Enki

Browser-based simulator for Arduino boards and microcontrollers (AVR and PIC), programmed with flowcharts. The plan, decisions, current week and known gaps are in `docs/ROADMAP.md`; read it before starting new work.

## Stack

- TypeScript everywhere we write code; React 19 + Vite for the app; Vitest for tests.
- `avr8js` simulates AVR chips. `@wokwi/elements` provides the board and part visuals (web components).
- CodeMirror 6 is the code editor.
- The compile server is plain Node (no framework, no runtime dependencies) running arduino-cli in Docker.
- The PIC simulator will be our own TypeScript code (do not use or port gpsim: GPL).

## Layout

- `src/sim/board.ts` — the `Board` interface every chip implements; parts only ever talk to this.
- `src/sim/avr/` — AVR boards on avr8js: `chips.ts` (ATmega328P, ATmega2560 configs), `avrBoard.ts`.
- `src/sim/boards.ts` — the boards users pick (Uno, Nano, Mega) with their pin tables.
- `src/sim/circuit.ts` — a board plus connected parts; `useCircuit.ts` runs one in real time for React.
- `src/parts/` — part behavior (`partTypes.ts`) and the part cards in the UI (`PartCard.tsx`).
- `src/examples/` — the starter project, also used by the cross-board tests.
- `src/editor/` — the CodeMirror editor component.
- `server/` — compile server (`index.ts` HTTP, `compile.ts` arduino-cli) and its `Dockerfile`.
- `shared/` — types used by both the app and the server (the compile API, board ids).
- `firmware/` — test programs and their compiled `.hex` files (committed, so tests run without a compiler).

## Commands

- `npm run server` — build and start the compile server in Docker (port 3001, localhost only)
- `npm run dev` — dev server on http://localhost:5173; it proxies `/api` to the compile server
- `npm test` — tests. `server/server.test.ts` (real sketches compiled and run on every board) runs only while the compile server is up; it is skipped otherwise.
- `npm run typecheck` — checks the app (`tsconfig.json`) and the server (`tsconfig.node.json`)
- `npm run build`, `npm run firmware`

## Adding things

- **A board:** add its id to `BOARD_IDS` (`shared/compileApi.ts`), its model and pin table to `src/sim/boards.ts`, its FQBN to `server/compile.ts` and the warm-up list in `server/Dockerfile`, and its picture to `src/BoardView.tsx`. The cross-board tests then cover it.
- **A part:** add its behavior to `src/parts/partTypes.ts`, its visual to `PartCard.tsx`, and register its Wokwi component in `src/wokwi-elements.ts` with JSX types in `src/wokwi-jsx.d.ts`.
- Take chip register addresses and vector numbers from avr-libc's headers (`iom328p.h`, `iomxx0_1.h`) and pin tables from the Arduino core's `variants/*/pins_arduino.h`, not from memory.

## Conventions

- Node runs the server's TypeScript directly (type stripping), so server code imports with `.ts` extensions, uses `import type` for types, and avoids TypeScript-only syntax such as enums and constructor parameter properties (`erasableSyntaxOnly`). This also applies to `src/sim/` and `src/parts/`, which the server tests import. App code under `src/` imports without extensions.
- Simulation tests assert on chip time (`board.timeSeconds`), never wall-clock time.
- Every roadmap week ends with its "Done when" check passing; mark it ✅ in `docs/ROADMAP.md`.
