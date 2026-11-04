import type { CPU } from 'avr8js';
import { HidKeyboard, HidMouse, reportKinds, type ReportKind } from '../hid';
import type { AvrUsb, UsbReply } from './usb';

/** An interface of the board's configuration, with its endpoints. */
export interface UsbInterface {
  number: number;
  class: number;
  subclass: number;
  protocol: number;
  /**
   * Each endpoint's address (with 0x80 for IN), type (2 bulk, 3 interrupt), largest packet, and for an interrupt
   * endpoint, how many frames apart the computer asks it for data.
   */
  endpoints: { address: number; type: number; size: number; interval: number }[];
  /** A HID interface's report descriptor length, from its HID descriptor. */
  reportLength?: number;
}

/** What the computer learnt of the board as it enumerated it. */
export interface UsbDevice {
  vendorId: number;
  productId: number;
  manufacturer: string;
  product: string;
  interfaces: UsbInterface[];
}

/** A control transfer: its SETUP packet's fields, and the data it sends (host to device). */
interface Request {
  type: number;
  request: number;
  value: number;
  index: number;
  length: number;
  data?: number[];
}

/** A step of a sequence the computer runs (see run()), which calls `next` once it's done. */
type Step = (next: () => void) => void;

interface Transfer {
  setup: number[];
  data?: number[];
  length: number;
  toHost: boolean;
  stage: 'setup' | 'in' | 'out' | 'status in' | 'status out';
  received: number[];
  done: (data: number[] | null) => void;
}

// Standard requests and descriptor types (USB 2.0, chapter 9), CDC's (USB CDC 1.2, PSTN 6.3) and HID's (HID 1.11, 7).
const GET_DESCRIPTOR = 6;
const SET_ADDRESS = 5;
const SET_CONFIGURATION = 9;
const DEVICE = 1;
const CONFIGURATION = 2;
const STRING = 3;
const INTERFACE = 4;
const ENDPOINT = 5;
const HID_DESCRIPTOR = 0x21;
const REPORT_DESCRIPTOR = 0x22;
const SET_IDLE = 0x0a;
const HID = 0x03;
const SET_LINE_CODING = 0x20;
const SET_CONTROL_LINE_STATE = 0x22;
const CDC_COMMUNICATION = 0x02;
const CDC_DATA = 0x0a;
const BULK = 2;
const INTERRUPT = 3;
// The serial monitor's settings: 9600 baud, 1 stop bit, no parity, 8 data bits; DTR and RTS on, as a port opens.
const LINE_CODING = [0x80, 0x25, 0x00, 0x00, 0, 0, 8];
const DTR_RTS = 0x03;

// USB 2.0's timings (7.1.7.3 and 9.2.6.3): the computer waits 100 ms after the board attaches, resets it for 10 ms,
// gives it 10 ms to recover, and 2 ms after SET_ADDRESS. Frames come each millisecond.
const ATTACH_SECONDS = 0.1;
const RESET_SECONDS = 0.01;
const RECOVERY_SECONDS = 0.01;
const ADDRESS_SECONDS = 0.002;
const FRAME_SECONDS = 0.001;
// How soon the computer comes back to the board after the board does something: about a full-speed packet's time.
const TRANSACTION_SECONDS = 0.00001;
const ADDRESS = 1;

/**
 * The computer at the other end of a board's USB cable, as the serial monitor sees it. When the board attaches, it
 * resets it, sends a start of frame each millisecond, and enumerates it: reads its descriptors, gives it an address and
 * picks its configuration. If it has a serial port (a CDC interface), the computer opens it at once, as if the serial
 * monitor were open: it sets its line coding and DTR, reads what it sends, and sends it what's typed. If it's a
 * keyboard or mouse (a HID interface), the computer reads its report descriptor, then asks it for reports as often as
 * its endpoint says (each millisecond on Arduino's), and types what the keyboard's say or moves the pointer.
 */
export class UsbHost {
  /** Bytes the board sent on its serial port. */
  onSerialData: ((bytes: number[]) => void) | null = null;
  /** The board, once enumerated. */
  device: UsbDevice | null = null;
  /** Whether the board's serial port is open (DTR set). */
  serialOpen = false;
  /** What the board has typed, once the computer has found it's a keyboard. */
  keyboard: HidKeyboard | null = null;
  /** Where the board has put the pointer, once the computer has found it's a mouse. */
  mouse: HidMouse | null = null;
  private readonly cpu: CPU;
  private readonly usb: AvrUsb;
  private readonly clockHz: number;
  private state: 'detached' | 'attaching' | 'running' = 'detached';
  /** Counts attachments, so what was waiting for an earlier one stops. */
  private session = 0;
  private address = 0;
  private maxPacket = 64;
  private transfer: Transfer | null = null;
  private serviceSoon = false;
  private serial: { endpointIn: number; endpointOut: number } | null = null;
  private readonly typed: number[] = [];
  /** The board's HID endpoints the computer asks for reports, and what each report ID is. */
  private hid: { endpoint: number; interval: number; kinds: Map<number, ReportKind> }[] = [];
  private frames = 0;

  constructor(cpu: CPU, usb: AvrUsb, clockHz: number) {
    this.cpu = cpu;
    this.usb = usb;
    this.clockHz = clockHz;
    usb.onActivity = () => {
      this.checkAttached();
      this.soon();
    };
  }

  /** Sends bytes to the board's serial port, once it's open and has room. */
  sendSerial(bytes: readonly number[]) {
    this.typed.push(...bytes);
    this.soon();
  }

  private checkAttached() {
    if (this.usb.attached && this.state === 'detached') {
      this.state = 'attaching';
      const session = ++this.session;
      this.after(ATTACH_SECONDS + RESET_SECONDS, () => {
        if (session !== this.session) return;
        this.usb.reset();
        this.state = 'running';
        this.frame(session);
        this.after(RECOVERY_SECONDS, () => session === this.session && this.enumerate());
      });
    } else if (!this.usb.attached && this.state !== 'detached') {
      this.session++;
      this.state = 'detached';
      this.address = 0;
      this.transfer = null;
      this.device = null;
      this.serial = null;
      this.serialOpen = false;
      this.hid = [];
    }
  }

  private frame(session: number) {
    if (session !== this.session) return;
    this.usb.frame();
    this.frames++;
    this.service();
    const seconds = this.cpu.cycles / this.clockHz;
    for (const { endpoint, interval, kinds } of this.hid) {
      if (this.frames % interval) continue;
      const reply = this.usb.in(this.address, endpoint);
      if (!Array.isArray(reply) || !reply.length) continue;
      // Arduino's reports start with their report ID.
      const [id, ...data] = reply;
      if (kinds.get(id) === 'keyboard') this.keyboard?.report(data, seconds);
      else if (kinds.get(id) === 'mouse') this.mouse?.report(data);
    }
    this.keyboard?.tick(seconds);
    this.after(FRAME_SECONDS, () => this.frame(session));
  }

  private after(seconds: number, callback: () => void) {
    this.cpu.addClockEvent(callback, Math.round(seconds * this.clockHz));
  }

  /** Comes back to the board soon, once, after it does something. */
  private soon() {
    if (this.state !== 'running' || this.serviceSoon) return;
    this.serviceSoon = true;
    this.after(TRANSACTION_SECONDS, () => {
      this.serviceSoon = false;
      if (this.state === 'running') this.service();
    });
  }

  /** Takes the control transfer on as far as the board lets it, then moves serial data both ways. */
  private service() {
    while (this.transfer && this.step(this.transfer));
    if (!this.serial) return;
    const { endpointIn, endpointOut } = this.serial;
    for (let packets = 0; packets < 8; packets++) {
      const reply = this.usb.in(this.address, endpointIn);
      if (!Array.isArray(reply)) break;
      if (reply.length) this.onSerialData?.(reply);
    }
    while (this.serialOpen && this.typed.length) {
      const packet = this.typed.slice(0, 64);
      if (this.usb.out(this.address, endpointOut, packet) !== 'ack') break;
      this.typed.splice(0, packet.length);
    }
  }

  /** Does the next stage of a control transfer. False while the board isn't ready for it. */
  private step(transfer: Transfer): boolean {
    const { usb, address } = this;
    const finish = (reply: UsbReply, data: number[] | null) => {
      if (reply === 'nak') return false;
      this.transfer = null;
      transfer.done(reply === 'stall' ? null : data);
      return true;
    };
    switch (transfer.stage) {
      case 'setup':
        if (!usb.setup(address, transfer.setup)) return false;
        transfer.stage = transfer.toHost ? 'in' : transfer.data ? 'out' : 'status in';
        return true;
      case 'in': {
        const reply = usb.in(address, 0);
        if (!Array.isArray(reply)) return finish(reply, null);
        transfer.received.push(...reply);
        // A short packet, or all that was asked for, ends the data.
        if (reply.length < this.maxPacket || transfer.received.length >= transfer.length) transfer.stage = 'status out';
        return true;
      }
      case 'out': {
        const reply = usb.out(address, 0, transfer.data!);
        if (reply !== 'ack') return finish(reply, null);
        transfer.stage = 'status in';
        return true;
      }
      case 'status in': {
        const reply = usb.in(address, 0);
        return finish(reply, transfer.received);
      }
      case 'status out': {
        const reply = usb.out(address, 0, []);
        return finish(reply, transfer.received.slice(0, transfer.length));
      }
    }
  }

  /** Starts a control transfer to endpoint 0; `done` gets the data, or null if the board stalled it. */
  private control(request: Request, done: (data: number[] | null) => void) {
    const { type, value, index, length, data } = request;
    this.transfer = {
      setup: [type, request.request, value & 0xff, value >> 8, index & 0xff, index >> 8, length & 0xff, length >> 8],
      data,
      length,
      toHost: (type & 0x80) !== 0,
      stage: 'setup',
      received: [],
      done,
    };
    this.soon();
  }

  /** Runs `steps` in turn, each starting the next when it's done; a step that fails stops them. */
  private run(steps: Step[]) {
    const session = this.session;
    const next = (index: number) => () => {
      if (session === this.session) steps[index]?.(next(index + 1));
    };
    next(0)();
  }

  /** A step that makes a control transfer, and if the board answers, hands `use` its data. */
  private request(request: Request | (() => Request), use: (data: number[]) => void = () => {}) {
    return (next: () => void) =>
      this.control(typeof request === 'function' ? request() : request, (data) => {
        if (!data) return;
        use(data);
        next();
      });
  }

  private enumerate() {
    const descriptor = (type: number, index: number, length: number, language = 0): Request => ({
      type: 0x80,
      request: GET_DESCRIPTOR,
      value: (type << 8) | index,
      index: language,
      length,
    });
    const device: UsbDevice = { vendorId: 0, productId: 0, manufacturer: '', product: '', interfaces: [] };
    let strings = { manufacturer: 0, product: 0 };
    let configuration = { value: 1, length: 9 };
    let language = 0;
    this.run([
      this.request(descriptor(DEVICE, 0, 64), (data) => (this.maxPacket = data[7] || 8)),
      this.request({ type: 0x00, request: SET_ADDRESS, value: ADDRESS, index: 0, length: 0 }),
      (next) =>
        this.after(ADDRESS_SECONDS, () => {
          this.address = ADDRESS;
          next();
        }),
      this.request(descriptor(DEVICE, 0, 18), (data) => {
        device.vendorId = data[8] | (data[9] << 8);
        device.productId = data[10] | (data[11] << 8);
        strings = { manufacturer: data[14], product: data[15] };
      }),
      this.request(descriptor(CONFIGURATION, 0, 9), (data) => {
        configuration = { value: data[5], length: data[2] | (data[3] << 8) };
      }),
      this.request(
        () => descriptor(CONFIGURATION, 0, configuration.length),
        (data) => (device.interfaces = parseInterfaces(data)),
      ),
      this.request(descriptor(STRING, 0, 255), (data) => (language = data[2] | (data[3] << 8))),
      this.request(
        () => descriptor(STRING, strings.manufacturer, 255, language),
        (data) => (device.manufacturer = parseString(data)),
      ),
      this.request(
        () => descriptor(STRING, strings.product, 255, language),
        (data) => (device.product = parseString(data)),
      ),
      this.request(() => ({ type: 0x00, request: SET_CONFIGURATION, value: configuration.value, index: 0, length: 0 })),
      (next) => {
        this.device = device;
        this.run([...this.openSerial(device), ...this.openHid(device)]);
        next();
      },
    ]);
  }

  /**
   * The steps that open the board's serial port, if it has one: the CDC communication interface and the data interface
   * after it.
   */
  private openSerial(device: UsbDevice): Step[] {
    const control = device.interfaces.find((i) => i.class === CDC_COMMUNICATION);
    const data = device.interfaces.find((i) => i.class === CDC_DATA);
    const bulkIn = data?.endpoints.find((e) => e.type === BULK && e.address & 0x80);
    const bulkOut = data?.endpoints.find((e) => e.type === BULK && !(e.address & 0x80));
    if (!control || !bulkIn || !bulkOut) return [];
    this.serial = { endpointIn: bulkIn.address & 0x0f, endpointOut: bulkOut.address };
    const classRequest = (request: number, value: number, data?: number[]): Request => ({
      type: 0x21,
      request,
      value,
      index: control.number,
      length: data?.length ?? 0,
      data,
    });
    return [
      this.request(classRequest(SET_LINE_CODING, 0, LINE_CODING)),
      this.request(classRequest(SET_CONTROL_LINE_STATE, DTR_RTS), () => (this.serialOpen = true)),
    ];
  }

  /**
   * The steps that start reading each of the board's HID interfaces: it's asked to send reports only when they
   * change (SET_IDLE, which a device may refuse), then for its report descriptor, which says which reports are a
   * keyboard's and which a mouse's.
   */
  private openHid(device: UsbDevice): Step[] {
    return device.interfaces.flatMap((hid) => {
      const endpoint = hid.endpoints.find((e) => e.type === INTERRUPT && e.address & 0x80);
      if (hid.class !== HID || !endpoint || !hid.reportLength) return [];
      const { number, reportLength } = hid;
      const setIdle: Step = (next) =>
        this.control({ type: 0x21, request: SET_IDLE, value: 0, index: number, length: 0 }, next);
      const getReportDescriptor = this.request(
        { type: 0x81, request: GET_DESCRIPTOR, value: REPORT_DESCRIPTOR << 8, index: number, length: reportLength },
        (data) => {
          const kinds = reportKinds(data);
          const found = new Set(kinds.values());
          if (found.has('keyboard')) this.keyboard ??= new HidKeyboard();
          if (found.has('mouse')) this.mouse ??= new HidMouse();
          this.hid.push({ endpoint: endpoint.address & 0x0f, interval: Math.max(endpoint.interval, 1), kinds });
        },
      );
      return [setIdle, getReportDescriptor];
    });
  }
}

/** The interfaces in a configuration descriptor, with their endpoints. */
function parseInterfaces(data: readonly number[]): UsbInterface[] {
  const interfaces: UsbInterface[] = [];
  for (let at = 0; at + 1 < data.length && data[at] > 0; at += data[at]) {
    if (data[at + 1] === INTERFACE) {
      interfaces.push({
        number: data[at + 2],
        class: data[at + 5],
        subclass: data[at + 6],
        protocol: data[at + 7],
        endpoints: [],
      });
    } else if (data[at + 1] === ENDPOINT && interfaces.length) {
      const size = data[at + 4] | (data[at + 5] << 8);
      const endpoint = { address: data[at + 2], type: data[at + 3] & 0x03, size, interval: data[at + 6] };
      interfaces.at(-1)!.endpoints.push(endpoint);
    } else if (data[at + 1] === HID_DESCRIPTOR && interfaces.length) {
      // The first class descriptor it lists is the report descriptor.
      interfaces.at(-1)!.reportLength = data[at + 7] | (data[at + 8] << 8);
    }
  }
  return interfaces;
}

/** A string descriptor's text, which is UTF-16. */
function parseString(data: readonly number[]): string {
  const units: number[] = [];
  for (let at = 2; at + 1 < Math.min(data.length, data[0]); at += 2) units.push(data[at] | (data[at + 1] << 8));
  return String.fromCharCode(...units);
}
