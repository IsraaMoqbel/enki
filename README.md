# enki

Browser-based simulator for Arduino boards and microcontrollers (AVR and PIC), programmed with flowcharts.

The plan is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Run it

Needs Node 24 and Docker.

```bash
npm install
```

Start the compile server (first run builds its Docker image, about a minute):

```bash
npm run server
```

In a second terminal, start the app:

```bash
npm run dev
```

Open http://localhost:5173, edit the sketch, and click **Run**.

## Test

```bash
npm test
```

## A public compile server

The compile server runs the compilers on programs from anyone. Run its image as `compose.yaml` does: read-only, with
`/tmp` as a tmpfs, no capabilities and `no-new-privileges`. It refuses to start on a writable file system. These
environment variables set it up:

- `RATE_LIMIT_BURST` and `RATE_LIMIT_PER_MINUTE`: how many programs each client address compiles at once, then each
  minute (10 and 20; `compose.yaml` raises them for running Enki locally). A school behind one address may want more.
- `TRUST_PROXY=1`: behind a reverse proxy, limit the address the proxy adds to `X-Forwarded-For`.
- `ENKI_WRITABLE=1`: start on a writable file system anyway, on a host that can't run containers read-only.
