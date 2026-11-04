import type { BoardId } from '../shared/compileApi';
import { ChipView } from './ChipView';
import { LeonardoView } from './LeonardoView';
import type { PinLevel } from './sim/board';
import { BOARDS } from './sim/boards';

interface Props {
  board: BoardId;
  /** The board's own LED on pin 13, on Arduino boards. */
  led13: boolean;
  powered: boolean;
  /** Each pin's level while running, shown on bare chips. */
  levels: Readonly<Record<string, PinLevel>>;
}

export function BoardView({ board, led13, powered, levels }: Props) {
  switch (board) {
    case 'uno':
      return <wokwi-arduino-uno led13={led13} ledPower={powered} />;
    case 'nano':
      return <wokwi-arduino-nano led13={led13} ledPower={powered} />;
    case 'mega':
      return <wokwi-arduino-mega led13={led13} ledPower={powered} />;
    case 'leonardo':
      return <LeonardoView led13={led13} powered={powered} />;
    case 'atmega328p':
    case 'attiny85':
    case 'pic16f877a':
    case 'pic16f84a':
    case 'pic18f4550': {
      const model = BOARDS[board];
      return <ChipView name={model.name} chip={model.chip!} levels={levels} />;
    }
  }
}
