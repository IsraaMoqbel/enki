import type { CPU } from 'avr8js';

// avr8js doesn't export the type of its interrupts.
type AVRInterruptConfig = Parameters<CPU['setInterruptFlag']>[0];

/** Where an AVR's USB controller has its registers in data memory, and its interrupt vectors (in words). */
export interface UsbConfig {
  USBCON: number;
  USBSTA: number;
  UDCON: number;
  UDINT: number;
  UDIEN: number;
  UDADDR: number;
  UDFNUML: number;
  UDFNUMH: number;
  UEINTX: number;
  UENUM: number;
  UERST: number;
  UECONX: number;
  UECFG0X: number;
  UECFG1X: number;
  UESTA0X: number;
  UESTA1X: number;
  UEIENX: number;
  UEDATX: number;
  UEBCLX: number;
  UEBCHX: number;
  UEINT: number;
  endpoints: number;
  generalInterrupt: number;
  endpointInterrupt: number;
}

// USBCON, USBSTA and UDCON bits.
const USBE = 1 << 7;
const FRZCLK = 1 << 5;
const VBUS = 1 << 0;
const SPEED = 1 << 3;
const DETACH = 1 << 0;
// UDINT and UDIEN bits.
const SOFI = 1 << 2;
const EORSTI = 1 << 3;
const GENERAL_INTERRUPTS = 0x7d;
const ADDEN = 1 << 7;
// UEINTX bits; UEIENX enables each flag with the same bit.
const TXINI = 1 << 0;
const STALLEDI = 1 << 1;
const RXOUTI = 1 << 2;
const RXSTPI = 1 << 3;
const NAKOUTI = 1 << 4;
const RWAL = 1 << 5;
const NAKINI = 1 << 6;
const FIFOCON = 1 << 7;
const FLAGS = TXINI | STALLEDI | RXOUTI | RXSTPI | NAKOUTI | NAKINI;
// UECONX, UECFG0X, UECFG1X and UESTA0X bits.
const EPEN = 1 << 0;
const STALLRQC = 1 << 4;
const STALLRQ = 1 << 5;
const EPDIR = 1 << 0;
const EPTYPE = 0xc0;
const ALLOC = 1 << 1;
const CFGOK = 1 << 7;

/** What a USB transaction got from the device: an IN packet's data, or the handshake. */
export type UsbReply = number[] | 'ack' | 'nak' | 'stall';

interface Bank {
  data: number[];
  /** IN: the program has handed it over to be sent. OUT: a packet from the computer is in it. */
  full: boolean;
  /** OUT: how many of its bytes the program has read. */
  read: number;
}

/** One of the controller's endpoints, as the program has configured it. */
class Endpoint {
  enabled = false;
  stalled = false;
  cfg0 = 0;
  cfg1 = 0;
  configured = false;
  size = 8;
  /** UEINTX's flags (FIFOCON and RWAL are worked out from the banks), and UEIENX. */
  flags = 0;
  enables = 0;
  banks: Bank[] = [];
  /** The bank the program reads or writes, and the order the full banks were filled in. */
  current = 0;
  readonly queue: Bank[] = [];
  /** A control endpoint's packet from the computer (a SETUP or OUT data), and the IN packet being written. */
  received: Bank | null = null;
  sending: number[] = [];
  /** A control endpoint's IN packet that the program has sent and the computer hasn't read yet. */
  sent: number[] | null = null;

  get control(): boolean {
    return (this.cfg0 & EPTYPE) === 0;
  }

  get isIn(): boolean {
    return (this.cfg0 & EPDIR) !== 0;
  }

  reset() {
    this.banks = Array.from({ length: (this.cfg1 >> 2) & 0x03 ? 2 : 1 }, () => ({ data: [], full: false, read: 0 }));
    this.current = 0;
    this.queue.length = 0;
    this.received = null;
    this.sending = [];
    this.sent = null;
    this.flags = this.isIn || this.control ? TXINI : 0;
  }
}

/**
 * The USB device controller of an AVR such as the ATmega32U4, from the datasheet's chapters on USB, as Arduino's core
 * drives it (USBCore.cpp). The program picks an endpoint with UENUM and reaches it through UEINTX, UEDATX and the
 * rest. A control endpoint (endpoint 0) gets SETUP packets (RXSTPI) and OUT data (RXOUTI), and sends an IN packet
 * when the program clears TXINI. Other endpoints have one or two banks: for IN, the program fills the current bank and
 * clears FIFOCON to send it, and for OUT, reads the packet in it and clears FIFOCON to free it. The general interrupt
 * comes for end of reset and start of frame, and the endpoint interrupt for the flags UEIENX enables.
 *
 * The computer at the other end of the cable (UsbHost) calls reset(), frame(), setup(), in() and out(). Each USB
 * transaction happens at once; bus timing, data toggles, isochronous endpoints, suspend and resume, and remote wake-up
 * aren't simulated.
 */
export class AvrUsb {
  /** Called when the program does something the computer may be waiting for. */
  onActivity: (() => void) | null = null;
  private readonly cpu: CPU;
  private readonly config: UsbConfig;
  private readonly endpoints: Endpoint[];
  private readonly general: AVRInterruptConfig;
  private readonly endpoint: AVRInterruptConfig;
  private frameNumber = 0;

  constructor(cpu: CPU, config: UsbConfig) {
    this.cpu = cpu;
    this.config = config;
    this.endpoints = Array.from({ length: config.endpoints }, () => new Endpoint());
    // Level interrupts: pending while a flag and its enable bit are set, whatever the program does on the way.
    const level = (address: number): AVRInterruptConfig => ({
      address,
      flagRegister: config.UDINT,
      flagMask: 0,
      enableRegister: config.UDIEN,
      enableMask: 0,
      constant: true,
    });
    this.general = level(config.generalInterrupt);
    this.endpoint = level(config.endpointInterrupt);

    const { data, readHooks, writeHooks } = cpu;
    data[config.USBCON] = FRZCLK;
    data[config.UDCON] = DETACH;
    const stored = (address: number, after: () => void) => {
      writeHooks[address] = (value) => {
        data[address] = value;
        after();
        return true;
      };
    };
    stored(config.USBCON, () => this.activity());
    stored(config.UDCON, () => this.activity());
    stored(config.UDIEN, () => this.updateInterrupts());
    stored(config.UDADDR, () => this.activity());
    readHooks[config.USBSTA] = () => VBUS | SPEED;
    // The program clears UDINT's flags by writing 0 to them.
    writeHooks[config.UDINT] = (value) => {
      data[config.UDINT] &= value;
      this.updateInterrupts();
      return true;
    };
    readHooks[config.UDFNUML] = () => this.frameNumber & 0xff;
    readHooks[config.UDFNUMH] = () => this.frameNumber >> 8;

    stored(config.UENUM, () => {});
    readHooks[config.UENUM] = () => data[config.UENUM] & 0x07;
    readHooks[config.UEINTX] = () => this.ueintx(this.selected);
    writeHooks[config.UEINTX] = (value) => {
      this.writeUeintx(this.selected, value);
      return true;
    };
    readHooks[config.UECONX] = () => (this.selected.enabled ? EPEN : 0) | (this.selected.stalled ? STALLRQ : 0);
    writeHooks[config.UECONX] = (value) => {
      const endpoint = this.selected;
      endpoint.enabled = (value & EPEN) !== 0;
      if (value & STALLRQ) endpoint.stalled = true;
      if (value & STALLRQC) endpoint.stalled = false;
      return true;
    };
    readHooks[config.UECFG0X] = () => this.selected.cfg0;
    writeHooks[config.UECFG0X] = (value) => {
      this.selected.cfg0 = value;
      return true;
    };
    readHooks[config.UECFG1X] = () => this.selected.cfg1;
    writeHooks[config.UECFG1X] = (value) => {
      const endpoint = this.selected;
      endpoint.cfg1 = value;
      endpoint.configured = (value & ALLOC) !== 0;
      endpoint.size = 8 << ((value >> 4) & 0x07);
      endpoint.reset();
      this.updateInterrupts();
      return true;
    };
    readHooks[config.UESTA0X] = () => {
      const endpoint = this.selected;
      return (endpoint.configured ? CFGOK : 0) | endpoint.queue.length;
    };
    readHooks[config.UESTA1X] = () => 0;
    readHooks[config.UEIENX] = () => this.selected.enables;
    writeHooks[config.UEIENX] = (value) => {
      this.selected.enables = value;
      this.updateInterrupts();
      return true;
    };
    // UERST resets the FIFOs of the endpoints its bits pick.
    writeHooks[config.UERST] = (value) => {
      this.endpoints.forEach((endpoint, index) => value & (1 << index) && endpoint.configured && endpoint.reset());
      data[config.UERST] = value;
      this.updateInterrupts();
      return true;
    };
    readHooks[config.UEDATX] = () => this.readByte(this.selected);
    writeHooks[config.UEDATX] = (value) => {
      this.writeByte(this.selected, value);
      return true;
    };
    readHooks[config.UEBCLX] = () => this.byteCount(this.selected) & 0xff;
    readHooks[config.UEBCHX] = () => this.byteCount(this.selected) >> 8;
    readHooks[config.UEINT] = () =>
      this.endpoints.reduce((bits, endpoint, index) => bits | (this.pending(endpoint) ? 1 << index : 0), 0);
  }

  /** Whether the program has the controller on and the board attached to the bus (USBE set, FRZCLK and DETACH clear). */
  get attached(): boolean {
    const { data } = this.cpu;
    return (data[this.config.USBCON] & (USBE | FRZCLK)) === USBE && (data[this.config.UDCON] & DETACH) === 0;
  }

  /** The address the program has taken (SET_ADDRESS), or 0. */
  get address(): number {
    const value = this.cpu.data[this.config.UDADDR];
    return value & ADDEN ? value & 0x7f : 0;
  }

  /** The end of a bus reset: every endpoint stops, and the address is 0 again. */
  reset() {
    for (const endpoint of this.endpoints) {
      endpoint.enabled = false;
      endpoint.configured = false;
      endpoint.stalled = false;
      endpoint.flags = 0;
      endpoint.enables = 0;
    }
    this.cpu.data[this.config.UDADDR] = 0;
    this.cpu.data[this.config.UDINT] |= EORSTI;
    this.updateInterrupts();
  }

  /** A start of frame, which the computer sends each millisecond. */
  frame() {
    this.frameNumber = (this.frameNumber + 1) & 0x7ff;
    this.cpu.data[this.config.UDINT] |= SOFI;
    this.updateInterrupts();
  }

  /** A SETUP packet to endpoint 0 at `address`. False while the endpoint isn't ready for one. */
  setup(address: number, bytes: readonly number[]): boolean {
    const endpoint = this.target(address, 0);
    if (!endpoint?.control) return false;
    // A SETUP clears a stall, and what the endpoint was sending.
    endpoint.stalled = false;
    endpoint.received = { data: [...bytes], full: true, read: 0 };
    endpoint.sending = [];
    endpoint.sent = null;
    endpoint.flags = (endpoint.flags & ~(TXINI | RXOUTI)) | RXSTPI;
    this.updateInterrupts();
    return true;
  }

  /** An IN token: what the endpoint has to send. */
  in(address: number, number: number): UsbReply {
    const endpoint = this.target(address, number);
    if (!endpoint) return 'nak';
    if (endpoint.stalled) return 'stall';
    if (endpoint.control) {
      // A control endpoint has one bank both ways: nothing goes back while the program hasn't read what came in.
      if (!endpoint.sent || endpoint.flags & (RXSTPI | RXOUTI)) return 'nak';
      const packet = endpoint.sent;
      endpoint.sent = null;
      endpoint.flags |= TXINI;
      this.updateInterrupts();
      return packet;
    }
    const bank = endpoint.isIn ? endpoint.queue.shift() : undefined;
    if (!bank) {
      endpoint.flags |= NAKINI;
      this.updateInterrupts();
      return 'nak';
    }
    const packet = bank.data;
    bank.data = [];
    bank.full = false;
    endpoint.flags |= TXINI;
    this.updateInterrupts();
    return packet;
  }

  /** An OUT packet for the endpoint: 'ack' if it took it, 'nak' while it has no room. */
  out(address: number, number: number, bytes: readonly number[]): UsbReply {
    const endpoint = this.target(address, number);
    if (!endpoint) return 'nak';
    if (endpoint.stalled) return 'stall';
    if (endpoint.control) {
      if (endpoint.flags & (RXSTPI | RXOUTI)) return 'nak';
      endpoint.received = { data: [...bytes], full: true, read: 0 };
      endpoint.flags |= RXOUTI;
      this.updateInterrupts();
      return 'ack';
    }
    // The banks fill in turn, after the one the program reads.
    const { banks, queue } = endpoint;
    if (endpoint.isIn || queue.length >= banks.length) {
      endpoint.flags |= NAKOUTI;
      this.updateInterrupts();
      return 'nak';
    }
    const bank = banks[(endpoint.current + queue.length) % banks.length];
    bank.data = [...bytes];
    bank.full = true;
    bank.read = 0;
    queue.push(bank);
    endpoint.flags |= RXOUTI;
    this.updateInterrupts();
    return 'ack';
  }

  private get selected(): Endpoint {
    return this.endpoints[this.cpu.data[this.config.UENUM] & 0x07] ?? this.endpoints[0];
  }

  /** The endpoint a transaction for `address` reaches, if the board is on the bus with that address and it's on. */
  private target(address: number, number: number): Endpoint | undefined {
    if (!this.attached || address !== this.address) return undefined;
    const endpoint = this.endpoints[number];
    return endpoint?.enabled && endpoint.configured ? endpoint : undefined;
  }

  private ueintx(endpoint: Endpoint): number {
    let value = endpoint.flags & FLAGS;
    if (!endpoint.control) {
      const bank = endpoint.banks[endpoint.current];
      if (endpoint.isIn && bank && !bank.full) {
        value |= FIFOCON;
        if (bank.data.length < endpoint.size) value |= RWAL;
      }
      if (!endpoint.isIn && bank?.full) {
        value |= FIFOCON;
        if (bank.read < bank.data.length) value |= RWAL;
      }
    }
    return value;
  }

  /** The program clears UEINTX's flags by writing 0 to them; clearing FIFOCON, or a control endpoint's TXINI, acts. */
  private writeUeintx(endpoint: Endpoint, value: number) {
    const cleared = this.ueintx(endpoint) & ~value;
    endpoint.flags &= ~(cleared & FLAGS);
    if (endpoint.control) {
      if (cleared & RXSTPI) {
        // The SETUP is taken, and the IN bank is free for the reply.
        endpoint.received = null;
        endpoint.flags |= TXINI;
      }
      if (cleared & RXOUTI) endpoint.received = null;
      if (cleared & TXINI) {
        endpoint.sent = endpoint.sending;
        endpoint.sending = [];
      }
    } else if (cleared & FIFOCON) {
      const bank = endpoint.banks[endpoint.current];
      if (endpoint.isIn) {
        bank.full = true;
        endpoint.queue.push(bank);
      } else {
        bank.full = false;
        bank.data = [];
        endpoint.queue.shift();
      }
      endpoint.current = (endpoint.current + 1) % endpoint.banks.length;
    }
    this.updateInterrupts();
    this.activity();
  }

  private readByte(endpoint: Endpoint): number {
    const bank = endpoint.control ? endpoint.received : endpoint.banks[endpoint.current];
    if (!bank?.full || bank.read >= bank.data.length) return 0;
    return bank.data[bank.read++];
  }

  private writeByte(endpoint: Endpoint, value: number) {
    if (endpoint.control) {
      if (endpoint.sending.length < endpoint.size) endpoint.sending.push(value);
      return;
    }
    const bank = endpoint.banks[endpoint.current];
    if (endpoint.isIn && bank && !bank.full && bank.data.length < endpoint.size) bank.data.push(value);
  }

  /** UEBCX: the bytes the program has written to the current IN bank, or has still to read from an OUT packet. */
  private byteCount(endpoint: Endpoint): number {
    if (endpoint.control) {
      return endpoint.received ? endpoint.received.data.length - endpoint.received.read : endpoint.sending.length;
    }
    const bank = endpoint.banks[endpoint.current];
    if (!bank) return 0;
    if (endpoint.isIn) return bank.full ? 0 : bank.data.length;
    return bank.full ? bank.data.length - bank.read : 0;
  }

  private pending(endpoint: Endpoint): boolean {
    return (endpoint.flags & endpoint.enables & FLAGS) !== 0;
  }

  private updateInterrupts() {
    const { cpu } = this;
    const { data } = cpu;
    if (data[this.config.UDINT] & data[this.config.UDIEN] & GENERAL_INTERRUPTS) cpu.queueInterrupt(this.general);
    else cpu.clearInterrupt(this.general, false);
    if (this.endpoints.some((endpoint) => this.pending(endpoint))) cpu.queueInterrupt(this.endpoint);
    else cpu.clearInterrupt(this.endpoint, false);
  }

  private activity() {
    this.onActivity?.();
  }
}
