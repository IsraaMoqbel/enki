# Enki's debugger for the Code tab's program on the Pico, which boot.py imports before main.py runs (debugPort.ts).
# Each time the program comes to a line of main.py, this reports the line, and how deep it is in main.py's calls,
# where the simulator watches. When the simulator asks, it first writes main.py's global variables out for the watch:
# a line each, the name, a tab and the value, then a 0 byte. MicroPython keeps no names for local variables.
import gc
import sys
from machine import mem32
from micropython import const
from uctypes import addressof

# The watchdog's scratch registers 0, 2 and 3.
_LINE = const(0x4005800C)
_WATCH_AT = const(0x40058014)
_ASK = const(0x40058018)
_DEPTH = const(1 << 20)
_READY = const(0xFFFFFFFF)
# Kinds of value the watch leaves out.
_HIDDEN = ("module", "function", "closure", "bound_method", "generator", "type")
# While tracing, each call makes a frame object, which the allocator finds room for more slowly the more the program
# has allocated since the heap was last collected; so it's collected every so many calls.
_COLLECT_EVERY = const(200)
_calls = [0]

_watch = bytearray(2048)
mem32[_WATCH_AT] = addressof(_watch)


def _depth(frame):
    depth = 0
    while frame:
        if frame.f_code.co_filename == "main.py":
            depth += 1
        # A call from code that started before tracing did has no frame object, which f_back says by having none.
        frame = getattr(frame, "f_back", None)
    return depth


def _write(names):
    lines = []
    for name in names:
        value = names[name]
        if name[0] == "_" or type(value).__name__ in _HIDDEN:
            continue
        try:
            shown = repr(value)
        except Exception:
            continue
        if len(shown) > 60:
            shown = shown[:59] + "…"
        lines.append(name + "\t" + shown)
    text = "\n".join(lines).encode()[: len(_watch) - 1]
    _watch[: len(text)] = text
    _watch[len(text)] = 0


def _trace(frame, event, arg):
    _calls[0] += 1
    if _calls[0] >= _COLLECT_EVERY:
        _calls[0] = 0
        gc.collect()
    if frame.f_code.co_filename != "main.py":
        return None
    depth = _depth(frame) * _DEPTH
    memory = mem32
    # A for loop's line comes twice on each turn: as the loop gets its next value, which MicroPython reports so a loop
    # on one line comes each turn, and as it gives it to the loop's variable.
    last = 0

    def lines(frame, event, arg):
        nonlocal last
        if event == "line":
            line = frame.f_lineno
            if line != last:
                last = line
                memory[_LINE] = depth + line
                if memory[_ASK]:
                    _write(frame.f_globals)
                    memory[_ASK] = 0
                    memory[_LINE] = _READY
        return lines

    return lines


sys.settrace(_trace)
