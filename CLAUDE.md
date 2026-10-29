# Enki

Browser-based simulator for Arduino boards and microcontrollers (AVR and PIC), programmed with flowcharts. The plan, decisions and current week are in `docs/ROADMAP.md`; read it before starting new work.

## Stack

- TypeScript everywhere we write code; React 19 + Vite for the app; Vitest for tests.
- `avr8js` simulates AVR chips. `@wokwi/elements` provides the board and part visuals (web components; add JSX types for each new one in `src/wokwi-elements.d.ts`).
- The PIC simulator will be our own TypeScript code (do not use or port gpsim: GPL).

## Layout

- `src/sim/` — chip simulation, independent of React (`uno.ts`, `intelHex.ts`), plus React hooks that drive it (`useUno.ts`).
- `firmware/` — test programs and their compiled `.hex` files (committed, so the app runs without a compiler).
- `scripts/build-firmware.sh` — rebuilds `firmware/` with the avr-gcc bundled with the Arduino IDE (`AVR_BIN` overrides its path).

## Commands

- `npm run dev` — dev server on http://localhost:5173
- `npm test` — tests (simulation tests run headless: they check pin timing in chip time)
- `npm run typecheck`, `npm run build`
- `npm run firmware` — rebuild the test firmware

## Conventions

- Simulation tests assert on chip time (`uno.timeSeconds`), never wall-clock time.
- Every roadmap week ends with its "Done when" check passing; mark it ✅ in `docs/ROADMAP.md`.
