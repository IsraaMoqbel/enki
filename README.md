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
