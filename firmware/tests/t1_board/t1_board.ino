// t1_board.ino: bring-up test 1. Prints chip model, flash size and PSRAM size every 2 s over USB CDC
// and blinks the on-board indicator LED (GPIO 8). Proves the board, cable and toolchain work.
#include <Arduino.h>

constexpr uint8_t PIN_LED = 8;

void setup() {
  Serial.begin(115200);
  pinMode(PIN_LED, OUTPUT);
}

void loop() {
  static uint32_t lastPrint = 0;
  static uint32_t lastBlink = 0;
  static bool ledOn = false;
  const uint32_t now = millis();

  if (now - lastBlink >= 500) {
    lastBlink = now;
    ledOn = !ledOn;
    digitalWrite(PIN_LED, ledOn ? HIGH : LOW);
  }
  if (now - lastPrint >= 2000) {
    lastPrint = now;
    Serial.printf("chip=%s rev=%u cores=%u flash=%u MB psram=%u MB (free %u KB)\n", ESP.getChipModel(),
                  (unsigned)ESP.getChipRevision(), (unsigned)ESP.getChipCores(),
                  (unsigned)(ESP.getFlashChipSize() / (1024 * 1024)), (unsigned)(ESP.getPsramSize() / (1024 * 1024)),
                  (unsigned)(ESP.getFreePsram() / 1024));
  }
}
