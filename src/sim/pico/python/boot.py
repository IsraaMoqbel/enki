# Enki: start USB and let the computer open its serial port, so main.py's first print() isn't lost.
import machine, time
usb = machine.USBDevice()
usb.builtin_driver = usb.BUILTIN_DEFAULT
usb.active(True)
time.sleep_ms(50)
del machine, time, usb
