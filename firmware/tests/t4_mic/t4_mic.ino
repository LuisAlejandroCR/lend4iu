// t4_mic.ino: bring-up test 4. INMP441 on I2S (WS 6, SCK 5, SD 4), 16 kHz mono 16-bit. Prints a live RMS
// level bar every 100 ms so a human can talk and watch it move. No audio leaves the board.
#include <Arduino.h>
#include <ESP_I2S.h>
#include <math.h>

constexpr int8_t PIN_I2S_WS = 6;
constexpr int8_t PIN_I2S_SCK = 5;
constexpr int8_t PIN_I2S_SD = 4;
constexpr uint32_t SAMPLE_RATE = 16000;
constexpr size_t FRAMES_PER_REPORT = SAMPLE_RATE / 10;  // 100 ms
constexpr int MIC_SHIFT = 14;  // INMP441 24-bit data is left-aligned in 32 bits; >>14 gives 16-bit with 4x gain
constexpr int BAR_WIDTH = 40;

I2SClass mic;
static int32_t raw[FRAMES_PER_REPORT];

void setup() {
  Serial.begin(115200);
  mic.setPins(PIN_I2S_SCK, PIN_I2S_WS, -1, PIN_I2S_SD);
  if (!mic.begin(I2S_MODE_STD, SAMPLE_RATE, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO, I2S_STD_SLOT_LEFT)) {
    Serial.println("mic I2S FAIL");
    return;
  }
  Serial.println("mic I2S OK: talk and watch the bar");
}

void loop() {
  const size_t got = mic.readBytes((char *)raw, sizeof(raw)) / sizeof(int32_t);
  if (got == 0) {
    delay(100);
    return;
  }
  double acc = 0;
  int32_t peak = 0;
  for (size_t i = 0; i < got; i++) {
    int32_t s = raw[i] >> MIC_SHIFT;
    if (s > 32767) s = 32767;
    if (s < -32768) s = -32768;
    acc += (double)s * s;
    if (abs(s) > peak) peak = abs(s);
  }
  const int rms = (int)sqrt(acc / got);
  int bar = (int)(BAR_WIDTH * log10f(1.0f + rms) / log10f(32768.0f));  // log scale: whisper to shout
  if (bar > BAR_WIDTH) bar = BAR_WIDTH;
  char line[BAR_WIDTH + 1];
  for (int i = 0; i < BAR_WIDTH; i++) line[i] = i < bar ? '#' : '.';
  line[BAR_WIDTH] = 0;
  Serial.printf("[%s] rms=%5d peak=%5d\n", line, rms, (int)peak);
}
