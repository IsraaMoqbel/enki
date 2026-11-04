import type { I2cDevice } from '../board';

/**
 * The devices on an I2C bus as its two wires' levels show them, for a controller that works the wires one bit at a
 * time. MicroPython's i2c.scan() does, as the RP2040's I2C controller can't address a device without sending it data:
 * a device answers its address by holding SDA low through the ninth clock (the acknowledge). Only addressing is
 * answered; data goes through the controller (PicoBoard.connectI2c).
 */
export class I2cPinBus {
  /** Whether a device holds SDA low now, acknowledging its address. */
  holdingSda = false;
  private readonly devices: ReadonlyMap<number, I2cDevice>;
  private sda = true;
  private scl = true;
  /** Idle; reading the address byte; a device acknowledging it; or past the address, until the stop. */
  private phase: 'idle' | 'address' | 'acknowledge' | 'after' = 'idle';
  private bits = 0;
  private address = 0;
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
    if (scl && wasScl && sda !== wasSda) {
      // SDA changing while SCL is high: falling is a start (or a repeated start), rising a stop.
      this.device?.stop();
      this.device = undefined;
      this.holdingSda = false;
      this.phase = sda ? 'idle' : 'address';
      this.bits = 0;
      this.address = 0;
      return;
    }
    const rose = scl && !wasScl;
    const fell = !scl && wasScl;
    if (this.phase === 'address' && rose) {
      this.address = (this.address << 1) | (sda ? 1 : 0);
      this.bits++;
    } else if (this.phase === 'address' && fell && this.bits === 8) {
      // The address's 7 bits, then 1 to read or 0 to write.
      const device = this.devices.get(this.address >> 1);
      this.device = device?.connect((this.address & 1) === 1) ? device : undefined;
      this.holdingSda = this.device !== undefined;
      this.phase = 'acknowledge';
    } else if (this.phase === 'acknowledge' && fell) {
      this.holdingSda = false;
      this.phase = 'after';
    }
  }
}
