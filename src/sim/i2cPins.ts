import type { I2cDevice } from './board';

/**
 * Where the bus is in a transfer: idle; reading the address byte; the addressed device acknowledging it; taking a
 * byte the controller writes, or acknowledging one; sending a byte the controller reads, or waiting for its
 * acknowledge; or past what's answered (nothing at the address, or the controller said it had read enough), until the
 * next start or stop.
 */
type Phase = 'idle' | 'address' | 'addressAck' | 'write' | 'writeAck' | 'read' | 'readAck' | 'after';

/**
 * The devices on an I2C bus as its two wires' levels show them, for a controller that works the wires one bit at a
 * time: the ATtiny85's USI, or MicroPython's i2c.scan() on the Pico, as the RP2040's I2C controller can't address a
 * device without sending it data. The controller clocks SCL; each bit is read while SCL is high, and SDA changes only
 * while it's low, except that SDA falling while SCL is high starts a transfer and rising stops it. The first byte is
 * the address (7 bits) and 1 to read or 0 to write; then the controller writes bytes, or reads them. After each byte,
 * whoever didn't send it holds SDA low through a ninth clock to acknowledge it.
 */
export class I2cPinBus {
  /** Whether a device holds SDA low now: acknowledging, or sending a 0. */
  holdingSda = false;
  private readonly devices: ReadonlyMap<number, I2cDevice>;
  private sda = true;
  private scl = true;
  private phase: Phase = 'idle';
  /** Bits of the byte being read in or sent out so far. */
  private bits = 0;
  private byte = 0;
  /** Whether the controller acknowledged the byte it read, so it wants another. */
  private more = false;
  private device: I2cDevice | undefined;

  constructor(devices: ReadonlyMap<number, I2cDevice>) {
    this.devices = devices;
  }

  /** The wires' levels, each low while anything holds it low. */
  update(sda: boolean, scl: boolean): void {
    const wasSda = this.sda;
    const wasScl = this.scl;
    this.sda = sda;
    this.scl = scl;
    if (scl && wasScl && sda !== wasSda) return this.startOrStop(!sda);
    if (scl && !wasScl) this.rose();
    else if (!scl && wasScl) this.fell();
  }

  /** SDA changed while SCL is high: falling is a start (or a repeated start), rising a stop. */
  private startOrStop(start: boolean) {
    this.device?.stop();
    this.device = undefined;
    this.holdingSda = false;
    this.phase = start ? 'address' : 'idle';
    this.bits = 0;
    this.byte = 0;
  }

  /** SCL rose: the controller reads SDA, or a device reads what the controller put there. */
  private rose() {
    if (this.phase === 'address' || this.phase === 'write') {
      this.byte = ((this.byte << 1) | (this.sda ? 1 : 0)) & 0xff;
      this.bits++;
    } else if (this.phase === 'read') {
      this.bits++;
    } else if (this.phase === 'readAck') {
      this.more = !this.sda;
    }
  }

  /** SCL fell: SDA may change, so a byte ends, an acknowledge starts or ends, or the next bit goes out. */
  private fell() {
    switch (this.phase) {
      case 'address':
        if (this.bits < 8) return;
        this.device = this.devices.get(this.byte >> 1);
        if (!this.device?.connect((this.byte & 1) === 1)) this.device = undefined;
        this.holdingSda = this.device !== undefined;
        this.phase = 'addressAck';
        return;
      case 'addressAck':
        if (!this.device) return this.release();
        if (this.byte & 1) return this.sendNext();
        this.holdingSda = false;
        this.phase = 'write';
        this.bits = 0;
        return;
      case 'write':
        if (this.bits < 8) return;
        this.holdingSda = this.device!.write(this.byte);
        this.phase = 'writeAck';
        return;
      case 'writeAck':
        this.holdingSda = false;
        this.phase = 'write';
        this.bits = 0;
        this.byte = 0;
        return;
      case 'read':
        if (this.bits < 8) return this.sendBit();
        // Let go of SDA for the controller's acknowledge.
        this.holdingSda = false;
        this.phase = 'readAck';
        return;
      case 'readAck':
        return this.more ? this.sendNext() : this.release();
    }
  }

  /** Starts sending the device's next byte, its top bit first. */
  private sendNext() {
    this.byte = this.device!.read() & 0xff;
    this.bits = 0;
    this.phase = 'read';
    this.sendBit();
  }

  private sendBit() {
    this.holdingSda = !(this.byte & (0x80 >> this.bits));
  }

  private release() {
    this.holdingSda = false;
    this.phase = 'after';
  }
}
