# Enki

Browser-based simulator for Arduino boards and microcontrollers (AVR and PIC), programmed with flowcharts. The plan, decisions and current week are in `docs/ROADMAP.md`; read it before starting new work.

## Stack

- TypeScript everywhere we write code; React 19 + Vite for the app; Vitest for tests.
- `avr8js` simulates AVR chips. `@wokwi/elements` provides the board and part visuals (web components; add JSX types for each new one in `src/wokwi-elements.d.ts`).
- CodeMirror 6 is the code editor.
- The compile server is plain Node (no framework, no runtime dependencies) running arduino-cli in Docker.
- The PIC simulator will be our own TypeScript code (do not use or port gpsim: GPL).

## Layout

- `src/sim/` — chip simulation, independent of React (`uno.ts`, `intelHex.ts`), plus React hooks that drive it (`useUno.ts`).
- `src/editor/` — the CodeMirror editor component.
- `server/` — compile server (`index.ts` HTTP, `compile.ts` arduino-cli) and its `Dockerfile`.
- `shared/` — types used by both the app and the server (the compile API).
- `firmware/` — test programs and their compiled `.hex` files (committed, so tests run without a compiler).
- `scripts/build-firmware.sh` — rebuilds `firmware/` with the avr-gcc bundled with the Arduino IDE (`AVR_BIN` overrides its path).

## Commands

- `npm run server` — build and start the compile server in Docker (port 3001, localhost only)
- `npm run dev` — dev server on http://localhost:5173; it proxies `/api` to the compile server
- `npm test` — tests. `server/server.test.ts` runs only while the compile server is up; it is skipped otherwise.
- `npm run typecheck` — checks the app (`tsconfig.json`) and the server (`tsconfig.node.json`)
- `npm run build`, `npm run firmware`

## Conventions

- Node runs the server's TypeScript directly (type stripping), so server code imports with `.ts` extensions, uses `import type` for types, and avoids TypeScript-only syntax such as enums (`erasableSyntaxOnly`). App code under `src/` imports without extensions.
- Simulation tests assert on chip time (`uno.timeSeconds`), never wall-clock time.
- Every roadmap week ends with its "Done when" check passing; mark it ✅ in `docs/ROADMAP.md`.
