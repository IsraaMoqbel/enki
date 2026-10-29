// JSX types for the Wokwi web components used so far. Add each new part here as it is used.
import type { DetailedHTMLProps, HTMLAttributes } from 'react';

type Element<Props> = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & Props;

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'wokwi-arduino-uno': Element<{ led13?: boolean; ledPower?: boolean }>;
      'wokwi-led': Element<{ color?: string; value?: boolean; label?: string }>;
    }
  }
}
