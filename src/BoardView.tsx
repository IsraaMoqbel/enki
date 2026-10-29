import type { BoardId } from '../shared/compileApi';

interface Props {
  board: BoardId;
  /** The board's own LED on pin 13. */
  led13: boolean;
  powered: boolean;
}

export function BoardView({ board, led13, powered }: Props) {
  switch (board) {
    case 'uno':
      return <wokwi-arduino-uno led13={led13} ledPower={powered} />;
    case 'nano':
      return <wokwi-arduino-nano led13={led13} ledPower={powered} />;
    case 'mega':
      return <wokwi-arduino-mega led13={led13} ledPower={powered} />;
  }
}
