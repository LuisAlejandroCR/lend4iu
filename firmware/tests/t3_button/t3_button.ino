// t3_button.ino: bring-up test 3. Debounced button on GPIO 7 (to GND, internal pull-up): prints
// "btn short" on release of a press under 800 ms and "btn long" once the hold reaches 800 ms. LED (GPIO 8) mirrors the press.
#include <Arduino.h>

constexpr uint8_t PIN_BTN = 7;
constexpr uint8_t PIN_LED = 8;
constexpr uint32_t DEBOUNCE_MS = 30;
constexpr uint32_t LONG_MS = 800;

void setup() {
  Serial.begin(115200);
  pinMode(PIN_BTN, INPUT_PULLUP);
  pinMode(PIN_LED, OUTPUT);
  Serial.println("t3 ready: press the button");
}

void loop() {
  static bool stable = false;  // debounced "pressed" state
  static bool lastRaw = false;
  static uint32_t rawChangedAt = 0;
  static uint32_t pressedAt = 0;
  static bool longSent = false;
  const uint32_t now = millis();
  const bool raw = digitalRead(PIN_BTN) == LOW;

  if (raw != lastRaw) {
    lastRaw = raw;
    rawChangedAt = now;
  }
  if (raw != stable && now - rawChangedAt >= DEBOUNCE_MS) {
    stable = raw;
    digitalWrite(PIN_LED, stable ? HIGH : LOW);
    if (stable) {
      pressedAt = now;
      longSent = false;
    } else if (!longSent) {
      Serial.println("btn short");
    }
  }
  if (stable && !longSent && now - pressedAt >= LONG_MS) {
    longSent = true;
    Serial.println("btn long");
  }
}
