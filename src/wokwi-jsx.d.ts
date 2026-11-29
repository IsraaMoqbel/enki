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
      'wokwi-servo': Element<{ angle?: number }>;
      'wokwi-hc-sr04': Element<object>;
      'wokwi-photoresistor-sensor': Element<{ ledPower?: boolean; ledDO?: boolean }>;
      'wokwi-7segment': Element<{ values?: number[]; color?: string }>;
      'wokwi-lcd1602': Element<{
        characters?: Uint8Array;
        font?: Uint8Array;
        backlight?: boolean;
        cursor?: boolean;
        blink?: boolean;
        cursorX?: number;
        cursorY?: number;
        pins?: 'full' | 'i2c' | 'none';
      }>;
    }
  }
}
