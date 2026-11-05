// Where code made from a flowchart in debug mode talks to the simulator on the Pico (pythonCodegen.ts, PicoBoard): the
// watchdog's scratch registers. A real Pico leaves SCRATCH0 to SCRATCH3 to programs (the boot ROM uses the others),
// so the same code runs there, its Waits waited out.

/** The program writes the number of the block that runs next to SCRATCH0. */
export const REPORT_BLOCK = 0x4005_800c;
/** SCRATCH1 reads SKIP_WAIT while the debugger steps over a Wait, until the program reports its next block. */
export const SKIP_WAIT_AT = 0x4005_8010;
/** The program writes where it keeps its variables' values to SCRATCH2 as it starts (Board.variablesAt). */
export const VARIABLES_AT = 0x4005_8014;
