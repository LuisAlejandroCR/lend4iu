// t2_screen.ino: bring-up test 2. Draws a white border on the full logical area, three R G B stripes, "ARRIBA" at the
// top edge and the rotation number with its size. Button on GPIO 7 cycles rotation 0..7; the
// human picks the one whose border shows on all four sides with readable, upright text in the mounted box.
#include <Arduino.h>
#include "board_config.h"

constexpr uint8_t PIN_BTN = 7;
constexpr uint32_t DEBOUNCE_MS = 30;

LGFX tft;
uint8_t rotation = TFT_ROTATION;

void draw() {
  tft.setRotation(rotation);
  const int w = tft.width();
  const int h = tft.height();
  tft.startWrite();
  tft.fillScreen(TFT_BLACK);
  const int top = 40, bottom = h / 2, sw = (w - 8) / 3;
  // Gray ramp (8 steps, black to near white) and four card backgrounds: mid tones expose gamma/driver mismatches
  // that pure R/G/B/black/white hide.
  const int gw = (w - 8) / 8, gy = bottom + 8, gh = 40;
  for (int i = 0; i < 8; i++) tft.fillRect(4 + i * gw, gy, gw, gh, tft.color888(i * 32, i * 32, i * 32));
  const uint32_t sw4[4] = {0x1E2430, 0x10151F, 0x0B5D1E, 0xFFC107};
  const int pw = (w - 8) / 4, py = gy + gh + 8, ph = 50;
  for (int i = 0; i < 4; i++)
    tft.fillRect(4 + i * pw, py, pw, ph, tft.color888((sw4[i] >> 16) & 0xFF, (sw4[i] >> 8) & 0xFF, sw4[i] & 0xFF));
  const uint16_t cols[3] = {TFT_RED, TFT_GREEN, TFT_BLUE};
  const char *labels[3] = {"R", "G", "B"};
  tft.setTextDatum(lgfx::middle_center);
  for (int i = 0; i < 3; i++) {
    tft.fillRect(4 + i * sw, top, sw, bottom - top, cols[i]);
    tft.setTextColor(i == 1 ? TFT_BLACK : TFT_WHITE);
    tft.setTextSize(3);
    tft.drawString(labels[i], 4 + i * sw + sw / 2, (top + bottom) / 2);
  }
  tft.drawRect(0, 0, w, h, TFT_WHITE);
  tft.drawRect(1, 1, w - 2, h - 2, TFT_WHITE);
  tft.setTextColor(TFT_WHITE);
  tft.setTextSize(2);
  tft.drawString("ARRIBA", w / 2, 20);
  char buf[32];
  snprintf(buf, sizeof(buf), "rot %u  %dx%d", (unsigned)rotation, w, h);
  tft.drawString(buf, w / 2, h - 25);
  tft.endWrite();
  Serial.printf("rotation=%u size=%dx%d rgbOrder=%d invert=%d ili9342=%d\n", (unsigned)rotation, w, h,
                (int)TFT_RGB_ORDER, (int)TFT_INVERT, (int)TFT_PANEL_ILI9342);
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_BTN, INPUT_PULLUP);
  tft.init();
  tft.setColorDepth(16);
  draw();
}

void loop() {
  static bool stable = false;
  static bool lastRaw = false;
  static uint32_t rawChangedAt = 0;
  const uint32_t now = millis();
  const bool raw = digitalRead(PIN_BTN) == LOW;
  if (raw != lastRaw) {
    lastRaw = raw;
    rawChangedAt = now;
  }
  if (raw != stable && now - rawChangedAt >= DEBOUNCE_MS) {
    stable = raw;
    if (stable) {
      rotation = (rotation + 1) & 7;
      draw();
    }
  }
}
