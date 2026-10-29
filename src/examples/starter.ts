import type { PartConfig } from '../parts/types';

/** The starter project: a knob dims an LED and a button plays a note. It only uses pins that every board has. */
export const STARTER_SKETCH = `// Turn the knob to dim the LED. Hold the button to play a note.
const int LED_PIN = 5;      // a ~ (PWM) pin, so analogWrite can dim it
const int BUTTON_PIN = 2;
const int KNOB_PIN = A0;
const int BUZZER_PIN = 8;

bool wasPressed = false;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
}

void loop() {
  int knob = analogRead(KNOB_PIN);   // 0 to 1023
  analogWrite(LED_PIN, knob / 4);    // 0 to 255

  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  if (pressed && !wasPressed) tone(BUZZER_PIN, 440);
  if (!pressed && wasPressed) noTone(BUZZER_PIN);
  wasPressed = pressed;
}
`;

export const STARTER_PARTS: PartConfig[] = [
  { id: 'led', kind: 'led', pin: '5' },
  { id: 'button', kind: 'button', pin: '2' },
  { id: 'knob', kind: 'potentiometer', pin: 'A0', value: 512 },
  { id: 'buzzer', kind: 'buzzer', pin: '8' },
];
