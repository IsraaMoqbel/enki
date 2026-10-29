import type { BoardId } from '../../shared/compileApi';
import { AvrBoard, avrPins, pinInfo, type AvrBoardSpec } from './avr/avrBoard';
import { ATMEGA2560, ATMEGA328P } from './avr/chips';
import type { Board, PinInfo, PinName } from './board';

export interface BoardModel {
  id: BoardId;
  name: string;
  pins: readonly PinInfo[];
  /** The pins the I2C bus uses. */
  i2c: { sda: PinName; scl: PinName };
  /** Starts a simulated board running a compiled program. */
  create(hex: string): Board;
}

// Pin codes follow the Arduino core's variants/*/pins_arduino.h (see avrPins for the format).
const ATMEGA328P_DIGITAL = 'D0 D1 D2 D3~ D4 D5~ D6~ D7 B0 B1~ B2~ B3~ B4 B5';
const MEGA_DIGITAL =
  'E0 E1 E4~ E5~ G5~ E3~ H3~ H4~ H5~ H6~ B4~ B5~ B6~ B7~ J1 J0 H1 H0 D3 D2 D1 D0 ' +
  'A0 A1 A2 A3 A4 A5 A6 A7 C7 C6 C5 C4 C3 C2 C1 C0 D7 G2 G1 G0 L7 L6 L5~ L4~ L3~ L2 L1 L0 B3 B2 B1 B0';

function avrBoard(model: Omit<BoardModel, 'pins' | 'create'>, spec: AvrBoardSpec): BoardModel {
  return { ...model, pins: spec.pins.map(pinInfo), create: (hex) => new AvrBoard(spec, hex) };
}

export const BOARDS: Record<BoardId, BoardModel> = {
  uno: avrBoard(
    { id: 'uno', name: 'Arduino Uno', i2c: { sda: 'A4', scl: 'A5' } },
    { chip: ATMEGA328P, clockHz: 16_000_000, pins: avrPins(ATMEGA328P_DIGITAL, 'C0 C1 C2 C3 C4 C5') },
  ),
  nano: avrBoard(
    { id: 'nano', name: 'Arduino Nano', i2c: { sda: 'A4', scl: 'A5' } },
    { chip: ATMEGA328P, clockHz: 16_000_000, pins: avrPins(ATMEGA328P_DIGITAL, 'C0 C1 C2 C3 C4 C5 - -') },
  ),
  mega: avrBoard(
    { id: 'mega', name: 'Arduino Mega 2560', i2c: { sda: '20', scl: '21' } },
    { chip: ATMEGA2560, clockHz: 16_000_000, pins: avrPins(MEGA_DIGITAL, 'F0 F1 F2 F3 F4 F5 F6 F7 K0 K1 K2 K3 K4 K5 K6 K7') },
  ),
};
