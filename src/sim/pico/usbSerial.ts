import { USBCDC, type RPUSBController } from 'rp2040js';

/**
 * The computer at the other end of the Pico's USB cable, with its serial port (CDC) open: what MicroPython prints
 * reaches it, and it sends what's typed. rp2040js's USBCDC enumerates the board and reads what it sends.
 *
 * A real computer answers the board's request for data (a bulk OUT transfer) only once it has some, refusing it (NAK)
 * until then. USBCDC answers at once, with nothing when there's nothing, so MicroPython asks again straight away and
 * never sleeps. This holds the request until there's something to send.
 */
export class UsbSerial {
  private readonly usb: RPUSBController;
  private readonly listeners = new Set<(byte: number) => void>();
  /** Bytes typed and not yet sent. */
  private readonly queue: number[] = [];
  /** The board's request for data, while the computer has none to answer it with. */
  private waiting: { endpoint: number; size: number } | null = null;

  constructor(usb: RPUSBController) {
    this.usb = usb;
    const cdc = new USBCDC(usb);
    cdc.onSerialData = (data) => {
      for (const byte of data) for (const listener of this.listeners) listener(byte);
    };
    // Endpoint 0's are the control transfers' status stages, which need no answer from here.
    usb.onEndpointRead = (endpoint, size) => {
      if (endpoint === 0) return;
      this.waiting = { endpoint, size };
      this.answer();
    };
  }

  onOutput(listener: (byte: number) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(bytes: Iterable<number>): void {
    this.queue.push(...bytes);
    this.answer();
  }

  private answer(): void {
    if (!this.waiting || !this.queue.length) return;
    const { endpoint, size } = this.waiting;
    this.waiting = null;
    this.usb.endpointReadDone(endpoint, Uint8Array.from(this.queue.splice(0, size)));
  }
}
