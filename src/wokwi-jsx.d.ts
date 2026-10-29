// JSX types for the Wokwi web components we use. Each one must also be registered in wokwi-elements.ts.
import type { DetailedHTMLProps, HTMLAttributes } from 'react';

type Element<Props> = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & Props;
type BoardProps = { led13?: boolean; ledPower?: boolean };

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'wokwi-arduino-uno': Element<BoardProps>;
      'wokwi-arduino-nano': Element<BoardProps>;
      'wokwi-arduino-mega': Element<BoardProps>;
      'wokwi-led': Element<{ color?: string; value?: boolean; brightness?: number; label?: string }>;
      'wokwi-pushbutton': Element<{ color?: string; label?: string }>;
      'wokwi-potentiometer': Element<{ value?: number; min?: number; max?: number }>;
      'wokwi-buzzer': Element<{ hasSignal?: boolean }>;
    }
  }
}
