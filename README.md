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

## Deploy

Enki runs on one Linux server with Docker: Caddy serves the app over HTTPS and passes `/api` to the compile server,
both started by `compose.prod.yaml` on top of `compose.yaml`. There are no accounts and no database: projects stay in
each browser, and the compile server keeps nothing once a program is compiled.

The server needs 2 CPUs, 4 GB of memory (each compile works in memory) and 10 GB of disk, with ports 80 and 443 open,
and a domain whose DNS points at it.

1. Install Docker, and clone this repository at the commit to deploy.
2. Copy the settings and set the domain (and, for classes, the limits it explains):

   ```bash
   cp deploy/env.example .env
   ```

3. Build and start it. The first build compiles SDCC from source, so it takes much longer than later ones:

   ```bash
   docker compose -f compose.yaml -f compose.prod.yaml up -d --build
   ```

4. Check that `https://<domain>/api/health` answers `{"ok":true}`, then open the site and run an Arduino example and
   a PIC example.

To update, pull the new commit and run step 3 again. Build the images on the server, and don't push them to a public
registry: they hold GPL tools (SDCC, gputils, the Arduino compilers), and handing out copies would mean offering their
source too.

### The compile server's settings

The compile server runs the compilers on programs from anyone. Run its image as `compose.yaml` does: read-only, with
`/tmp` as a tmpfs, no capabilities and `no-new-privileges`. It refuses to start on a writable file system. These
environment variables set it up (`compose.prod.yaml` passes them on from `.env`):

- `CONCURRENT_COMPILES`: how many programs compile at once (2), about one for each CPU. A program that finds them all
  busy waits its turn, up to `COMPILE_WAIT_SECONDS` (30), behind at most 100 others, before it's told the compiler is
  busy.
- `RATE_LIMIT_BURST` and `RATE_LIMIT_PER_MINUTE`: how many programs each client address compiles at once, then each
  minute (10 and 20; `compose.yaml` raises them for running Enki locally). A school behind one address may want more.
- `TRUST_PROXY=1`: behind a reverse proxy, limit the address the proxy adds to `X-Forwarded-For`.
- `ENKI_WRITABLE=1`: start on a writable file system anyway, on a host that can't run containers read-only.
