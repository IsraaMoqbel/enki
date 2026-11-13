// Where code being debugged talks to the simulator on the Pico (PicoBoard): the watchdog's scratch registers. A real
// Pico leaves SCRATCH0 to SCRATCH3 to programs (the boot ROM uses the others), so the same code runs there.
//
// Code made from a flowchart in debug mode (pythonCodegen.ts) reports its blocks, and its Waits are waited out. The
// Code tab's program is traced by Enki's own module (python/_enki_debug.py), which reports main.py's lines.

/** The program writes the number of the block that runs next to SCRATCH0. */
export const REPORT_BLOCK = 0x4005_800c;
/** SCRATCH1 reads SKIP_WAIT while the debugger steps over a Wait, until the program reports its next block. */
export const SKIP_WAIT_AT = 0x4005_8010;
/** The program writes where it keeps its variables' values to SCRATCH2 as it starts (Board.variablesAt). */
export const VARIABLES_AT = 0x4005_8014;

/**
 * The Code tab's program writes each line of main.py it comes to to SCRATCH0, as the line plus LINE_DEPTH for each of
 * main.py's calls it's in (1 in the program itself); and WATCH_READY once it has written its variables when asked.
 */
export const REPORT_LINE = REPORT_BLOCK;
export const LINE_DEPTH = 1 << 20;
export const WATCH_READY = 0xffff_ffff;
/**
 * Where it writes main.py's global variables as text, WATCH_BYTES long: a line each, the name, a tab and the value
 * (repr), then a 0 byte. It writes the address to SCRATCH2 as it starts.
 */
export const WATCH_AT = VARIABLES_AT;
export const WATCH_BYTES = 2048;
/** The simulator sets SCRATCH3 for the variables at the next line; the program clears it once it has written them. */
export const WATCH_ASK = 0x4005_8018;
