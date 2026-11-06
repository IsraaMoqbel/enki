import type { BoardId } from '../shared/compileApi';
import { ChipView } from './ChipView';
import { LeonardoView } from './LeonardoView';
import type { PinLevel } from './sim/board';
import { BOARDS } from './sim/boards';

interface Props {
  board: BoardId;
  /** Whether the board's own LED is on: pin 13's on Arduino boards, GP25's on the Pico. */
  led: boolean;
  powered: boolean;
  /** Each pin's level while running, shown on bare chips. */
  levels: Readonly<Record<string, PinLevel>>;
}

export function BoardView({ board, led, powered, levels }: Props) {
  switch (board) {
    case 'uno':
      return <wokwi-arduino-uno led13={led} ledPower={powered} />;
    case 'nano':
      return <wokwi-arduino-nano led13={led} ledPower={powered} />;
    case 'mega':
      return <wokwi-arduino-mega led13={led} ledPower={powered} />;
    case 'leonardo':
      return <LeonardoView led13={led} powered={powered} />;
    case 'atmega328p':
    case 'atmega328p8':
    case 'attiny85':
    case 'pic16f877a':
    case 'pic16f84a':
    case 'pic18f4550': {
      const model = BOARDS[board];
      return <ChipView name={model.name} chip={model.chip!} levels={levels} />;
    }
    case 'pico':
      return <ChipView name={BOARDS.pico.name} chip={BOARDS.pico.chip!} levels={levels} led={led} />;
  }
}
