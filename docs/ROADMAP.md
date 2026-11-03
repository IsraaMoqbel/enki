# Enki roadmap

Enki is a browser-based simulator for Arduino boards and microcontrollers: build a program as a flowchart, then run it on a simulated chip with simulated parts (LEDs, sensors, displays).

Target: 18 weeks of building plus 4 weeks of buffer, one developer full-time. The buffer weeks went to the PIC18F4550 (Phase 5). Phase 6 then closes the known gaps that matter most to students, and Phase 7 puts the board and parts on a canvas you wire by dragging.

## Decisions

1. **Programs are stored as a tree and drawn as a flowchart.** Free-form arrow graphs can't be turned into clean code; a tree turns into C++ and C easily.
2. **Real firmware runs on simulated chips.** User programs are compiled on a server (arduino-cli for AVR, SDCC for PIC) and the resulting HEX runs in the browser.
3. **AVR simulation uses avr8js. PIC simulation is written here in TypeScript.** gpsim is GPL, so it is not used. The PIC simulator is checked against the free simulator in Microchip's MPLAB X by running the same programs in both (`npm run pic-comparison`). Where MPLAB X and the datasheet disagree, Enki follows the datasheet: MPLAB X drops a ninth return address instead of overwriting the first, reads PORTA as 0 once ADCON1 has made any of its pins analog, and doesn't capture when the program writes the CCP pin as an output. MPLAB X doesn't simulate the timing of the serial port or the I2C controller, so those follow the datasheet alone. On the PIC18F4550, MPLAB X works out DC (and OV after a borrow) for ADDWFC, SUBWFB and SUBFWB from a sum without the carry, keeps 30 return addresses instead of 31, counts 1 cycle for a write to PCL instead of 2, doesn't load PCLATH when ADDWF PCL reads PCL, lets the program clear RCON's TO and PD, reads the device ID and memory past program memory as 0xFF, doesn't simulate PORTD's pull-ups (RDPU), and makes a pulse instead of a toggle in compare mode 0010; each comparison program that shows it says why (`mplabDiffers`). Where the datasheet doesn't say, Enki follows MPLAB X, as with the PIC18's A/D conversions (12 TAD and a cycle) and its compare matches (which hold through the cycle after the timer reaches CCPRx).
4. **One flowchart, two code generators:** Arduino C++ for AVR, C for SDCC on PIC, with a thin layer so the blocks look the same on both.
5. **Wires carry signals only** (from week 30). A wire runs from a part's pin to a board pin and is the pin choice a dropdown makes, so the simulator and generated code don't change. 5 V and GND stay implied by each part's variant (a button wired to GND or to 5 V), as there's no circuit solver. Until week 30, parts get their pins from a dropdown.
6. **Each part is written once** against a shared pin interface, so it works on every chip.
7. **The code editor is CodeMirror 6, not Monaco.** It is a fraction of the size and bundles without a CDN, which matters on school laptops.
8. **Expressions in blocks are typed, in C syntax** (`count < 10`), with `and`, `or` and `not` also accepted. They read the same in the generated code, and mistakes get plain-language messages on the block. Blocks for the parts' readings come in week 6.
9. **Drag and drop is our own, on pointer events,** so it works with a mouse, a trackpad or a touchscreen. Every drop spot also has a + button, for adding blocks without dragging.
10. **Parts have names, and flowcharts use them:** a block per part action ("led1: Turn on") and readings in expressions (`knob1.position`, `button1.pressed`, `sensor1.distance`). Each part's actions, readings and generated code live in one table (`src/flowchart/partCode.ts`), which the PIC code generator can mirror in week 14.
11. **Generated code is what a student could have written:** plain Arduino, or plain C for the PIC with Enki's library (decision 15), and the Code tab of each flowchart example starts with it. It's one-way: editing the code doesn't change the flowchart.
12. **Flowcharts always run as a debug build.** Before each block, the code reports the block's number through the AVR's general-purpose I/O registers (GPIOR0–2), which the simulator watches, so it can highlight and pause without changing the program's timing noticeably. Variables are `volatile`, and the compile server returns their addresses from the compiled file (`avr-nm`), so the watch reads them straight from chip memory. A PIC has no spare registers, so the code writes the block's number to three unimplemented addresses (`PicChip.debugPort`: 0x95–0x97 on the PIC16F877A, 0x50–0x52 on the PIC16F84A), which a real chip ignores and the simulator watches; variables' addresses come from gplink's map and their sizes from SDCC's assembly.
13. **Bare chips name pins by port (PB3), as on the datasheet; each pin also records how its Arduino core numbers it** (`PinInfo.code`, plus `analogCode` for `analogRead`). Generated code uses the numbers, and switching boards moves parts and Set pin blocks to the same number. Chips are drawn as DIP packages with each pin's level (`src/ChipView.tsx`), the PIC16F877A too. The bare ATmega328P assumes a 16 MHz crystal and compiles as an Uno; the ATtiny85 uses ATTinyCore 1.5.2 on its internal 8 MHz oscillator. PIC pins have no Arduino numbers, so each records the Uno pin it stands in for (`PinInfo.arduino`: RB0 for 2, RC2 for the PWM pin 5, RA0 for A0), and switching between an Arduino and a PIC keeps parts and blocks in place.
14. **PIC programs are C for SDCC, without Microchip's files.** XC8's licence doesn't clearly allow hosting it (`docs/pic-compiler.md`), so the compile server builds SDCC 4.5.0 from source with only its PIC14 port (and, from week 20, its PIC16 port for the PIC18) and without its non-free PIC headers, which come from Microchip files licensed only for use with Microchip devices. gputils assembles and links, with its Microchip-marked header and linker script folders removed. Enki's own files take their place in `server/pic`, one set per chip: the register header (`pic16f877a.h`, `pic16f84a.h`, with XC8's bit names such as `RB0` and `TRISB0`), delays (`delay.h`, also as XC8's `__delay_ms`), register equates and a linker script, all from the datasheets. Both PICs run a 4 MHz crystal, which keeps the simulator well ahead of real time on slow laptops.
15. **On a PIC, flowcharts become C with Enki's library** (`server/pic/include/enki.h`), which does what Arduino's core and libraries do: `delay` and `millis` by Timer1 counting microseconds, servos timed by CCP2, tones by Timer0, brightness by PWM on CCP1 and CCP2, the A/D, LCD and ultrasonic sensor, and the serial port (`serial_print_number`, `serial_read`). Pins are written as the chip's bits (`RB0 = HIGH;`), or on the PIC18 its latch bits (`LATB0 = HIGH;`), as writing a PIC18's port reads its pins first; and `src/flowchart/picPartCode.ts` mirrors each part's Arduino code. The library is built into an archive once per server, so a program links only what it uses: SDCC gives every function RAM of its own, and the chip has 368 bytes. Its interrupt routine indexes byte arrays only, since anything wider calls a library routine the program might be in the middle of.
16. **The PIC16F84A gets the part of the library its Timer0 and ports can do:** pins, buttons, LEDs on and off, tones, the seven-segment display and delays (busy loops, as it has no Timer1). Its header defines what it lacks (`ENKI_HAS_TIMER1`, `_CCP`, `_ADC`, `_MSSP` are left out), and the flowchart says on the block when a part or `millis()` needs one of them. It has 68 bytes of RAM and 1K words of program memory, so the compile server says which of the two a program ran out of.
17. **The serial monitor shows what a program sends from Arduino's Serial (USART0) or the PIC's USART, and sends it what you type, ending each line as you choose** (no line ending, newline, carriage return, or both, as in Arduino's monitor; newline at first). Flowcharts print with a Print block (`Serial.println`, or `serial_print_*` on a PIC), which starts the serial port at 9600 baud and takes its pins. Boards without a serial port the simulator reads (the ATtiny85, whose Serial is in software, and the PIC16F84A) have no monitor, and a Print block there has a problem. Output is decoded as UTF-8, so text in any language prints.
18. **Projects are files and links, without accounts.** Save writes a `.enki` file (JSON: the board, flowchart, parts and Code tab programs) and Open reads one; Share puts the same JSON, compressed, after `#project=` in a link, which browsers don't send to any server. Reading a file or link checks every field and keeps only those Enki knows, since either can come from anyone. A change to the format that older Enki can't read increases `VERSION` in `src/project.ts`. The browser also keeps the project as it changes (localStorage, as a project file's JSON with its name and the example it came from) and opens it again on the next visit; a shared link asks first before it replaces a changed project.
19. **Compiler errors in code made from a flowchart show on the block or variable they're in.** The generator records what wrote each line (`GeneratedCode.lineOwners`); errors with no line in the program, such as running out of memory, show as the compiler's output.
20. **Each board offers the examples that run on it, at least three** (`examplesFor` in `src/examples/examples.ts`). Flowchart examples run on both families, their Code tab made from the flowchart for the board; code examples are Arduino sketches or C programs for the PICs, and a project's two versions share an id, so an example that hasn't been changed opens again in its other version when the board changes. The PIC programs write straight to the chip's registers, as a PIC course would; code made from flowcharts uses Enki's library instead. The PIC18F4550 runs the PIC16F877A's C programs with its own configuration (`#pragma config`), its latches for outputs, and its register names where they differ (ADCON2, SSPCON1).

21. **The PIC18 has a CPU of its own** (`src/sim/pic18/pic18Cpu.ts`), as its instructions, memory map and interrupts share little with the PIC16's. It runs the standard instruction set; a program that turns on the extended set (XINST) is refused, as SDCC doesn't use it. MOVWF, CLRF and SETF don't read the register first (unlike the PIC16's read-modify-write), or writing TMR1L in 16-bit mode would spoil the high byte it takes from TMR1H. Its peripherals are mostly the PIC16's, which take their register addresses as a layout (`PIC18_TIMER1`, `pic18f4550Ports`) and see either CPU through `PicCore`; Timer0, the watchdog and the A/D, which work differently, are its own (`src/sim/pic18`). Its programs, peripherals included, are checked against MPLAB X like the PIC16's, with their own comparison programs (`src/sim/pic18/comparison`, `npm run pic-comparison -- pic18`).

22. **On the PIC18, Enki brings what SDCC's non-free files would.** Of SDCC's PIC16-port libraries only libsdcc (arithmetic, from SDCC's own sources) is built, since the others compile against the non-free headers. Enki supplies the rest in `server/pic`: the register header and file (`pic18f4550.h`, `registers-18f4550.c`), a linker script (`18f4550.lkr`), start-up code (`startup18.c`: it clears RAM, copies variables' start values from gplink's `cinit` table, sets up SDCC's stack and calls `main`; assembly, as SDCC 4.5.0 crashes compiling the copy as C), and the routines that pick libsdcc's EEPROM pointer code for the chip (`lib/eeprom_pointers.c`). Programs set the configuration bytes with `#pragma config`, as in XC8, and gpasm knows the settings' names. The PIC18F4550 runs a 4 MHz crystal too (`FOSC = XT_XT`), so Enki's library times it as it does the PIC16s, writing outputs to the LAT registers.

23. **Undo and Redo step through the board, flowchart and parts** (`src/history.ts`). Everything typed in one field, from when it gets focus until it loses it, is one step, with the renaming that follows a changed name, so Undo never leaves blocks using a name nothing has. The Code tab's editor keeps its own undo, and Ctrl+Z there is its. Opening an example, a file, a link or a new project starts Undo afresh, as it replaces the Code tab's programs too.

24. **An input pin reads its voltage** (`src/sim/inputs.ts`): 5 V or 0 V where a part connects it to 5 V or GND, else what a part applies (a knob's wiper), else 5 V from its pull-up, else a voltage it floats at, which changes at random every 50 ms. As a digital input it reads HIGH from 2.5 V on every chip, and the A/D measures the same voltage. The push button comes wired to GND (for INPUT_PULLUP, so only on pins with a pull-up) or to 5 V with its own pull-down resistor, which fits any pin. A board's floating pins take their voltages from the random numbers `BoardModel.create` is given: the same seeded ones in tests, fresh ones each run in the app. A board built straight from its class, as the PIC comparison programs are, doesn't float its pins, as MPLAB X's simulator doesn't. A PIC reads an analog pin as LOW, so a flowchart can't read a knob's pin both as analog and with digitalRead there, as an Arduino can (the flowchart says so).

25. **The LCD is wired through an I2C backpack or to 6 pins** (RS, E and D4–D7, in 4-bit mode, with RW to GND), chosen on the part like the backpack's address, so a flowchart keeps working when the wiring changes. A part's pins can belong to some of its variants (`PartPin.variants`, `partPins`). Wired to pins, it's Arduino's LiquidCrystal (1.0.7, on the compile server), or on a PIC `lcd_init_pins` in Enki's library, whose other LCD functions take `LCD_PINS` as its address; the library keeps one LCD's pins. Each of its pins' latch and bit is in a variable of its own, and the pins are written straight, as array indexing and `enki_pin_write` cost SDCC hundreds of words. A PIC16 keeps 8 return addresses and the interrupt routine can take one, so the library goes at most 5 calls below `setup()` and `loop()`. On a PIC, new parts take the pins standing in for an Uno's, in the Uno's order (RB0 for 2), so they go where they would on an Uno, and not on RA4, which can't drive HIGH. The PIC16F84A gets no LCD: its code needs more of the chip's RAM than programs have, and the flowchart says so.

26. **Flowcharts read the line typed in the serial monitor as `typed`**, compared with "text in quotes" (`typed == "on"`) or shown as it is (Print, an LCD's print). Text in quotes goes nowhere else, and typed nowhere else, as flowchart variables hold no text. The program reads a line at the start of each pass of Loop and each time round a While or Repeat, so typed holds a line while the code after it runs once, and is "" the rest of the time; a While loop can wait for one (`typed != "go"`). A line ends with a newline or carriage return, or 100 ms after its last character, for a monitor that sends no line ending, so every line ending works; it keeps its first 16 characters, an LCD's row. The Arduino code does this in a `readTyped()` function written into the sketch. On a PIC, Enki's library's interrupt routine receives each line as its bytes come (`serial_read_line`, `serial_line`, `serial_line_is`), since the serial port holds only two bytes and a flowchart can be waiting; it writes the line through a pointer, so its buffer is linked only by programs that read lines.

27. **Step skips the Wait it steps over; Continue waits.** In a debug build a Wait is the board's delay with a check for the debugger (`enkiWait`, or `enki_wait` on a PIC), which ends it at once when Step tells the board to (`Board.skipWait`): an AVR then finds `SKIP_WAIT` in GPIOR0, and a PIC reads it at the debug port's third address, until the program's next report. A real chip never sees it: an AVR's reports leave 1 in GPIOR0, and a PIC reads its unimplemented addresses as 0. The Wait's time doesn't pass, so `millis()` then runs behind. While the flowchart runs, the watch also shows the part readings it uses (`knob1.position`), worked out from each part's input as it is now (`PartReading.now`, `src/flowchart/watch.ts`), so a knob turned while paused shows what the next block will read.

28. **The compile server can be public.** Its container runs read-only, with `/tmp` in memory, where each compile works and nothing can be run (`compose.yaml`); arduino-cli's build cache, warmed while the image is built, is copied there at start. The server won't start on a writable file system unless `ENKI_WRITABLE=1`. Each client address starts up to 10 compiles at once, then 20 a minute (`RATE_LIMIT_BURST`, `RATE_LIMIT_PER_MINUTE`); past that, the reply is 429 with how many seconds to wait, which the app shows. Behind a reverse proxy, `TRUST_PROXY=1` counts the address the proxy adds last to `X-Forwarded-For`. A program can be up to 64 KB. Running Enki locally, `compose.yaml` raises the limits, as the tests compile hundreds of programs.

29. **The board and parts sit on a canvas** (`src/canvas`), which pans by dragging its background or the board, and zooms with its buttons or a pinch (Ctrl and the scroll wheel); the wheel alone scrolls the page, as the canvas sits in it. The board stays at (0, 0), and each part's position is saved with it (`PartConfig.at`, optional, so older Enki reads the project and leaves it out). Parts without one, from an example or an older project, are placed right of the board in columns as the app shows them (`placeParts`), and keep that place once any part changes; on a bigger board, parts that would be on it are placed again. Parts come from the palette, dragged to a spot or clicked to go where there's room. Pressing a button's cap or a knob works the part instead of moving it, so those drag by their frame. The selected part's settings show under the canvas; a part with focus moves with the arrow keys (one Undo step while it keeps focus) and goes with Delete. The canvas selects a part as it gets focus, so a name being typed is finished, and renamed in the flowchart, before another part's settings show.

## Phase 1: AVR boards (weeks 1–4)

| Week | Build | Done when |
|---|---|---|
| 1 | Vite + TypeScript app with avr8js | A simulated LED blinks on the Uno ✅ |
| 2 | Compile server (arduino-cli in Docker), code editor (CodeMirror) | Type C++, click Run, and it runs ✅ |
| 3 | Shared pin interface; LED, button, potentiometer, buzzer; Nano and Mega | One sketch runs on all 3 boards ✅ |
| 4 | Servo, ultrasonic sensor, 7-segment display, 16×2 LCD | A distance reading shows on the LCD ✅ |

## Phase 2: Flowchart + bare AVR chips (weeks 5–8)

| Week | Build | Done when |
|---|---|---|
| 5 | Flowchart editor: sequence, if, loop, delay, variables | You can drag together a traffic light ✅ |
| 6 | Flowchart → Arduino C++ | Arduino version done ✅ |
| 7 | Debugging: highlight the running block, pause, step, breakpoints, variable watch | You can step through a flowchart ✅ |
| 8 | Bare chips: ATmega328P, ATtiny85 | A flowchart runs on a bare ATtiny85 ✅ |

## Phase 3: PIC simulator (weeks 9–13)

| Week | Build | Done when |
|---|---|---|
| 9 | PIC16F877A core: 35 instructions, memory banks, stack | Hand-written test programs pass ✅ |
| 10 | Automatic comparison with MPLAB X's simulator | 100 test programs match ✅ |
| 11 | Pins, timers, interrupts, clock/config settings | An LED blinks on time from a timer interrupt ✅ |
| 12 | ADC, PWM, serial port, I2C | A potentiometer reading shows over serial ✅ |
| 13 | PIC compile server (SDCC), connected to the shared pin interface | The Phase 1 parts work on the PIC ✅ |

## Phase 4: PIC flowchart + polish (weeks 14–18)

| Week | Build | Done when |
|---|---|---|
| 14 | Flowchart → C for SDCC | Same flowchart runs on the Uno and the PIC16F877A ✅ |
| 15 | Debugging on PIC; PIC16F84A | You can step through a flowchart on PIC ✅ |
| 16 | Serial monitor, errors shown on blocks, save/load, share link | A shared link opens your project ✅ |
| 17 | Example projects for each chip | 3 examples per family ✅ |
| 18 | Testing with 3 students or teachers | A newcomer builds blink without help |

## Phase 5: PIC18F4550 (weeks 19–22)

These were the buffer weeks; the PIC18 takes them.

| Week | Build | Done when |
|---|---|---|
| 19 | PIC18 CPU: the standard instruction set, access bank and BSR, FSRs, return stack, table reads, multiplier, interrupt priorities | Over 100 programs end as they do in MPLAB X ✅ |
| 20 | Compile server: SDCC's PIC18 port with Enki's own register header, linker script and start-up code; Enki's library on the PIC18 | A C program for the PIC18F4550 compiles, links and runs on the CPU ✅ |
| 21 | Peripherals (ports with LAT, Timer0–3, EUSART, A/D, CCP, MSSP) and the 40-pin board | The Phase 1 parts work on the PIC18F4550 ✅ |
| 22 | Flowcharts, debugger and examples on the PIC18 | Same flowchart runs on the Uno, the PIC16F877A and the PIC18F4550 ✅ |

## Phase 6: Known gaps (weeks 23–28)

The gaps students and teachers would meet first, most used first. The rest stay in Known gaps and Later.

| Week | Build | Done when |
|---|---|---|
| 23 | Keeping your work: the project kept in the browser as you go, undo and redo, and the flowchart scrolling while a block is dragged to its edge | Reload the page and the project is still there; Ctrl+Z undoes the last change ✅ |
| 24 | Inputs wired as real ones are: a button to 5 V with a pull-down resistor, inputs with nothing connected that float, and digitalRead on an analog pin with a knob on it | A button to 5 V lights an LED on every board ✅ |
| 25 | The parallel LCD (6 pins): Arduino's LiquidCrystal, and Enki's library on the PICs | The distance meter shows on a parallel LCD on the Uno, the PIC16F877A and the PIC18F4550 ✅ |
| 26 | Serial both ways in flowcharts (a reading for what was typed), and the monitor's line ending choice | A flowchart turns an LED on when you type "on" ✅ |
| 27 | Debugger: part readings in the watch, and Step over a Wait without waiting | Stepping over a 3 s Wait takes no time, and the knob's position shows in the watch ✅ |
| 28 | The compile server ready to be public: rate limiting, a read-only file system, a limit on program size | Too many programs from one address are told to wait, and the server runs read-only ✅ |

## Phase 7: The canvas (weeks 29–32)

The board and parts on a canvas, wired by dragging (decision 5).

| Week | Build | Done when |
|---|---|---|
| 29 | A canvas: parts placed freely around the board, pan and zoom, a parts palette, the selected part's settings beside it, positions saved with the project | You drag a knob onto the canvas and it stays there after a reload ✅ |
| 30 | Wires: drag from a part's pin to a board pin; it snaps, and a pin that doesn't fit says why (no pull-up, no PWM); delete a wire to unplug | Wiring an LED to pin 13 by dragging makes it blink |
| 31 | Every board: pin positions for the bare chips, an I2C LCD's wires to SDA and SCL, shared and serial pins marked; older projects and the examples wired automatically | Every example opens wired on every board |
| 32 | Polish: wire colours and bends, touch and pinch, small screens; the pin dropdowns stay in the part's settings for keyboard users | Wiring the distance meter works on a tablet |

## Later

- Arduino Leonardo (ATmega32u4, USB)
- MicroPython on the Raspberry Pi Pico (rp2040js)
- Debugging code typed in the Code tab
- Libraries users add themselves
- The Mega's Serial1–3 and SPI; I2C and Servo on the ATtiny85; the ATmega328P's internal 8 MHz oscillator
- The PICs' data EEPROM and comparators

## Known gaps

- A digital input reads HIGH from 2.5 V on every chip. Real ones switch somewhere between their datasheet's low and high levels, which differ by chip and pin (a PIC's TTL inputs switch nearer 1.4 V), and their Schmitt trigger inputs switch at two levels. A floating pin takes a new random voltage every 50 ms; a real one follows what's near it, such as a hand.
- The Mega's extra serial ports (Serial1–3) and SPI aren't set up yet.
- On the AVR boards, I2C transfers finish instantly instead of taking bus time.
- Sketches can only use libraries installed on the compile server: Servo, LiquidCrystal, LiquidCrystal I2C, and those in the Arduino core (Wire, SPI, EEPROM). Users can't add their own yet.
- The ATtiny85 has no I2C here (its USI isn't connected to the I2C bus), so no LCD; the Servo library isn't installed for it; PB5 stays the reset pin. The bare ATmega328P has no option for its internal 8 MHz oscillator.
- Debugging works for flowcharts, not for code typed in the Code tab. Stepping over a part block that waits, such as Play a note, waits it out. The watch shows readings as the parts give them now, not what the program last read, and doesn't show typed.
- The canvas: Safari's trackpad pinch doesn't zoom (it sends gesture events, not Ctrl and the wheel), nor does a two-finger pinch on a touchscreen; the buttons do. A part dropped on another stays there, on top. The palette takes several rows on a phone. Until week 30, the canvas shows which pins a part uses only as text by its name, and not for parts with more than two.
- A browser keeps one project: in two tabs, a reload opens whichever was changed last. A link holds the whole project, so a big one makes a long link that some apps cut short. Undo doesn't go back past opening an example, a file, a link or a new project.
- The serial monitor has no baud rate setting (the simulator passes bytes whatever the rate). The ATtiny85's Serial, which ATTinyCore does in software on PB0 and PB1, doesn't reach it. Flowcharts read only text typed, not a number (typed can't be worked out with), and keep a line's first 16 characters. On a PIC, a line that comes before the program has read the one before it is lost; an Arduino keeps 64 bytes of them.
- PIC: `delay_us` can't wait less than its call takes (about 30 µs at 4 MHz), and `millis()` starts again from 0 after about 71 minutes. `map`, `min`, `max`, `abs` and `constrain` are macros, as in Arduino, so an argument can be worked out twice. A flowchart with many parts can run out of the chip's RAM; the compile server says so. Decimals cost the most: SDCC's float routines each take RAM of their own (dividing alone 61 bytes), so a flowchart that divides and prints decimals uses over 300 of the PIC16F877A's 368 bytes. Printed decimals round an exact half up (0.125 shows as 0.13, where Arduino's float arithmetic prints 0.12). On the PIC16F84A that comes soon: whole numbers are 4 bytes, `%` and `/` on them take about 24 bytes of SDCC's library RAM, and decimals don't fit its program memory. Tones and the seven-segment display don't fit it either: Enki's `tone` and `show_digit`, with the pin functions they share, need more program memory and RAM than it has, so the doorbell and dice examples aren't offered on it. Nor does an LCD, wired either way. SDCC's start-up code alone takes 12 bytes of RAM and about 300 words of program memory, which code of Enki's own could save. Up to 4 servos; brightness on RC1 can't go with a servo (both need CCP2), and a pin that the A/D's setting makes analog along with a knob, or a knob's own pin while its position is read, can't be used digitally (the flowchart says so on the block). One LCD can be wired to pins. A distance reading can be a few cm off (up to about 7) when a servo's interrupt comes just as the echo starts or ends, as the library times the echo by watching its pin.
- PIC18: its I2C is on RB0 and RB1, which stand for Arduino pins 2 and 3, so an LCD on I2C can't go with parts on those pins (the app shows the pin as shared). USB, the streaming parallel port, the comparators and the data EEPROM aren't simulated, and TBLWT moves TBLPTR but doesn't write program memory. The extended instruction set isn't simulated. RC4 and RC5 (USB's D− and D+) are inputs only, so parts aren't offered them; RA6 is OSC2 and RE3 the MCLR pin, so neither is a port. Buttons wired to GND go only on PORTB, whose pull-ups Enki's code turns on, though RDPU gives PORTD pull-ups too. `delay_us` can't wait less than its call takes, about 55 µs (SDCC's PIC18 code passes arguments on its stack).
- PIC: the program starts at once, without the power-up and oscillator start-up timers' delays, and the watchdog uses the typical 18 ms period (real chips range from 7 to 33 ms). The comparators, the parallel slave port and low-voltage programming's hold on RB3 aren't simulated, and RC0 and RC1 stay port pins while the Timer1 oscillator runs. The serial port's TX pin idles high without showing each bit, and its synchronous mode, SPI and I2C device (slave) mode aren't simulated.

## Open risks

- XC8 v4.00 is free, but its licence agreement neither allows nor forbids hosting it for other people, and it forbids publishing an image that contains it, so the compile server uses SDCC. Moving to XC8 later needs Microchip's OK in writing; the questions to send them are in `docs/pic-compiler.md`.
- SDCC's PIC14 port is little maintained. SDCC 4.5.0 crashes on some expressions (a 32-bit result passed straight to an 8-bit parameter, in the PIC distance meter example), and its pCode optimizer, which SDCC itself calls "slightly faulty", dropped needed loads of W twice in weeks 13–14 (a shift in `delay_ms.c`, `256 - period` in `tone.c`); the compile server turns it off with `--no-pcode-opt`. Students can still meet such bugs, and see SDCC's message as it is.
- ATTinyCore's package index (drazzy.com) has an expired HTTPS certificate, so the compile server installs the 1.5.2 release from GitHub, pinned by SHA-256. A newer version needs its checksum updated in `server/Dockerfile`.
- The compile server runs gcc on code from users. An `#include` of an absolute path can print another file's contents in an error, so the server's container must never hold secrets. It runs read-only and limits each address (decision 28), but one address can still keep both of its compiles busy, and a school behind one address shares one limit.
