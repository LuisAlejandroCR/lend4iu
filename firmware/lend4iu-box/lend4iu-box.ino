// lend4iu-box.ino: firmware of the optional lend4iu USB box (ESP32-S3). Speaks JSON lines over USB serial:
// listen/stop/show from the web; hello, btn, audio and audio_end back. No Wi-Fi, no network, no inference; the web decides everything.
// USB link runs through the board CH343 UART bridge; 921600 baud fits ~45 kB/s of base64 audio.
static const unsigned long BOX_BAUD = 921600;
#include <Arduino.h>
#include <ArduinoJson.h>
#include <ESP_I2S.h>
#include <string.h>
#include "board_config.h"
#include "cards.h"
#include "tone.h"

#ifndef LEND4IU_BEEP
#define LEND4IU_BEEP 1  // 1 = short beep on button press through the MAX98357A
#endif

static const char FW_NAME[] = "lend4iu-box/0.2-colibri";

// Pins (firmware/PINOUT.md)
constexpr uint8_t PIN_BTN = 7;
constexpr uint8_t PIN_LED = 8;  // lit while the microphone is recording
constexpr int8_t PIN_MIC_WS = 6;
constexpr int8_t PIN_MIC_SCK = 5;
constexpr int8_t PIN_MIC_SD = 4;
constexpr int8_t PIN_AMP_BCLK = 15;
constexpr int8_t PIN_AMP_LRC = 16;
constexpr int8_t PIN_AMP_DIN = 17;

// Audio: 16 kHz mono s16le, 100 ms chunks (3200 bytes), 15 s max (150 chunks)
constexpr uint32_t SAMPLE_RATE = 16000;
constexpr size_t CHUNK_SAMPLES = SAMPLE_RATE / 10;
constexpr uint32_t MAX_CHUNKS = 150;
constexpr size_t READ_FRAMES = 320;  // 20 ms per I2S read keeps the loop responsive
constexpr int MIC_SHIFT = 12;        // 24-bit INMP441 sample in 32-bit slot; /2^12 gives s16 with 16x gain
constexpr float MIC_HP_HZ = 200.0f;  // high-pass: the box noise floor sits below ~200 Hz, speech above (2026-11-23 traces)
constexpr int32_t MIC_KNEE = 20000;  // soft limiter: linear below, bends smoothly toward 32767 above (loud voice up close)
constexpr uint32_t MIC_WARMUP_MS = 100;  // INMP441 output is invalid for ~85 ms after clocks start

// Button
constexpr uint32_t DEBOUNCE_MS = 30;
constexpr uint32_t LONG_MS = 800;

constexpr size_t RX_MAX = 1024;
constexpr uint32_t HELLO_REPEAT_MS = 3000;

Cards cards;
I2SClass mic;
#if LEND4IU_BEEP
I2SClass spk;
#endif

// ---- serial output -------------------------------------------------------------------------------

static void sendLine(const char *s, size_t n) {
  Serial.write((const uint8_t *)s, n);
  Serial.write('\n');
}

static void sendHello() {
  char line[64];
  const int n = snprintf(line, sizeof(line), "{\"t\":\"hello\",\"fw\":\"%s\"}", FW_NAME);
  sendLine(line, (size_t)n);
}

static void sendBtn(bool isLong) {
  const char *l = isLong ? "{\"t\":\"btn\",\"press\":\"long\"}" : "{\"t\":\"btn\",\"press\":\"short\"}";
  sendLine(l, strlen(l));
}

static void sendAudioEnd(uint32_t seq) {
  char line[48];
  const int n = snprintf(line, sizeof(line), "{\"t\":\"audio_end\",\"seq\":%lu}", (unsigned long)seq);
  sendLine(line, (size_t)n);
}

static size_t base64Encode(const uint8_t *in, size_t n, char *out) {
  static const char T[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  size_t o = 0, i = 0;
  for (; i + 2 < n; i += 3) {
    const uint32_t v = ((uint32_t)in[i] << 16) | ((uint32_t)in[i + 1] << 8) | in[i + 2];
    out[o++] = T[(v >> 18) & 63];
    out[o++] = T[(v >> 12) & 63];
    out[o++] = T[(v >> 6) & 63];
    out[o++] = T[v & 63];
  }
  if (i + 1 == n) {
    const uint32_t v = (uint32_t)in[i] << 16;
    out[o++] = T[(v >> 18) & 63];
    out[o++] = T[(v >> 12) & 63];
    out[o++] = '=';
    out[o++] = '=';
  } else if (i + 2 == n) {
    const uint32_t v = ((uint32_t)in[i] << 16) | ((uint32_t)in[i + 1] << 8);
    out[o++] = T[(v >> 18) & 63];
    out[o++] = T[(v >> 12) & 63];
    out[o++] = T[(v >> 6) & 63];
    out[o++] = '=';
  }
  return o;
}

// ---- recording -----------------------------------------------------------------------------------

static bool listening = false;
static uint32_t nextSeq = 0;     // seq of the next chunk to send; the first chunk of a clip is 0
static uint32_t warmupLeft = 0;  // frames still to discard
static int16_t chunk[CHUNK_SAMPLES];
static size_t chunkFill = 0;
static char audioLine[64 + (CHUNK_SAMPLES * 2 / 3 + 2) * 4];

static void emitChunk() {
  if (chunkFill == 0) return;
  const int head = snprintf(audioLine, sizeof(audioLine), "{\"t\":\"audio\",\"seq\":%lu,\"pcm\":\"", (unsigned long)nextSeq);
  size_t n = (size_t)head;
  n += base64Encode((const uint8_t *)chunk, chunkFill * sizeof(int16_t), audioLine + n);
  audioLine[n++] = '"';
  audioLine[n++] = '}';
  sendLine(audioLine, n);
  nextSeq++;
  chunkFill = 0;
}

// 2nd-order Butterworth high-pass (RBJ biquad), state reset per clip. Also removes the INMP441 DC offset.
static float hpB0, hpB1, hpA1, hpA2, hpX1, hpX2, hpY1, hpY2;
static bool hpPrimed = false;  // first valid sample seeds the state, so the DC offset does not ring

static void hpReset() {
  const float w = 2.0f * (float)M_PI * MIC_HP_HZ / SAMPLE_RATE;
  const float c = cosf(w), al = sinf(w) / sqrtf(2.0f), a0 = 1.0f + al;
  hpB0 = (1.0f + c) / 2.0f / a0;  // b2 == b0
  hpB1 = -(1.0f + c) / a0;
  hpA1 = -2.0f * c / a0;
  hpA2 = (1.0f - al) / a0;
  hpX1 = hpX2 = hpY1 = hpY2 = 0;
  hpPrimed = false;
}

static inline float hpStep(float x) {
  if (!hpPrimed) {
    hpX1 = hpX2 = x;
    hpPrimed = true;
  }
  const float y = hpB0 * (x + hpX2) + hpB1 * hpX1 - hpA1 * hpY1 - hpA2 * hpY2;
  hpX2 = hpX1;
  hpX1 = x;
  hpY2 = hpY1;
  hpY1 = y;
  return y;
}

static void startListening() {
  if (listening) return;
  mic.setPins(PIN_MIC_SCK, PIN_MIC_WS, -1, PIN_MIC_SD);
  if (!mic.begin(I2S_MODE_STD, SAMPLE_RATE, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO, I2S_STD_SLOT_LEFT)) return;
  listening = true;
  cards.setQuiet(true);  // no animation redraws while recording: display SPI showed up as 850-1450 RMS bursts
  nextSeq = 0;
  chunkFill = 0;
  warmupLeft = (SAMPLE_RATE * MIC_WARMUP_MS) / 1000;
  hpReset();
  digitalWrite(PIN_LED, HIGH);
}

// Ends the clip: flushes the partial chunk, then audio_end with the seq of the last chunk sent (0 if none).
static void stopListening() {
  if (!listening) return;
  listening = false;
  mic.end();
  cards.setQuiet(false);
  digitalWrite(PIN_LED, LOW);
  emitChunk();
  sendAudioEnd(nextSeq == 0 ? 0 : nextSeq - 1);
}

// Above MIC_KNEE: y = K + e*R/(e+R), e = |x|-K, R = 32767-K. Slope 1 at the knee, never reaches 32767.
static inline int32_t softLimit(int32_t x) {
  const int32_t a = x < 0 ? -x : x;
  if (a <= MIC_KNEE) return x;
  constexpr int64_t R = 32767 - MIC_KNEE;
  const int64_t e = a - MIC_KNEE;
  const int32_t y = MIC_KNEE + (int32_t)((e * R) / (e + R));
  return x < 0 ? -y : y;
}

static void serviceMic() {
  if (!listening) return;
  static int32_t raw[READ_FRAMES];
  const size_t got = mic.readBytes((char *)raw, sizeof(raw)) / sizeof(int32_t);
  // A panel transfer couples into the mic (2026-11-23: 5 000-23 000 RMS bursts): drop this block and the next one.
  static uint8_t dropBlocks = 0;
  if (cards.takePushed()) dropBlocks = 2;
  if (dropBlocks > 0) {
    dropBlocks--;
    return;
  }
  uint64_t energy = 0;  // sum of squares of the samples kept from this block, for the on-screen voice meter
  uint32_t kept = 0;
  for (size_t i = 0; i < got; i++) {
    if (warmupLeft > 0) {
      warmupLeft--;
      continue;
    }
    int32_t s = softLimit((int32_t)(hpStep((float)raw[i]) * (1.0f / (1 << MIC_SHIFT))));
    if (s > 32767) s = 32767;
    if (s < -32768) s = -32768;
    chunk[chunkFill++] = (int16_t)s;
    energy += (uint64_t)((int64_t)s * s);
    kept++;
    if (chunkFill == CHUNK_SAMPLES) {
      emitChunk();
      if (nextSeq >= MAX_CHUNKS) {
        stopListening();
        return;
      }
    }
  }
  if (kept > 0) cards.setLevel((uint16_t)sqrtf((float)(energy / kept)));
}

// ---- speaker -------------------------------------------------------------------------------------

// Idle speaker pins are driven low: left floating, the amp picked up the display SPI traffic as noise on every redraw.
static void speakerPinsLow() {
  const int pins[3] = {PIN_AMP_BCLK, PIN_AMP_LRC, PIN_AMP_DIN};
  for (int pin : pins) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
}

#if LEND4IU_BEEP
// Plays a short tone sequence in one I2S session, only outside a capture. write() only queues into the 6x240-frame
// DMA ring (90 ms), so 120 ms of silence is pushed before end(); ending right after the tone cut it to a click.
static void playTones(const Tone *tones, size_t count) {
  if (listening) return;
  spk.setPins(PIN_AMP_BCLK, PIN_AMP_LRC, PIN_AMP_DIN);
  if (!spk.begin(I2S_MODE_STD, SAMPLE_RATE, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO)) {
    speakerPinsLow();
    return;
  }
  constexpr size_t BLOCK = 320;  // frames, 20 ms
  static int16_t buf[BLOCK * 2];
  const uint32_t fade = SAMPLE_RATE / 200;  // 5 ms ramps avoid clicks
  for (size_t k = 0; k < count; k++) {
    const uint32_t total = (SAMPLE_RATE * tones[k].ms) / 1000;
    const float step = 2.0f * (float)M_PI * tones[k].hz / SAMPLE_RATE;
    float phase = 0;
    uint32_t done = 0;
    while (done < total) {
      size_t f = 0;
      for (; f < BLOCK && done < total; f++, done++) {
        float env = 1.0f;
        if (done < fade) env = (float)done / fade;
        else if (total - done < fade) env = (float)(total - done) / fade;
        const int16_t v = tones[k].hz == 0 ? 0 : (int16_t)(sinf(phase) * 6000.0f * env);
        phase += step;
        buf[f * 2] = v;
        buf[f * 2 + 1] = v;
      }
      spk.write((const uint8_t *)buf, f * 2 * sizeof(int16_t));
      cards.tick(millis());
    }
  }
  memset(buf, 0, sizeof(buf));
  for (int i = 0; i < 6; i++) {
    spk.write((const uint8_t *)buf, sizeof(buf));
    cards.tick(millis());
  }
  spk.end();
  speakerPinsLow();
}

// Audio cues: rising = recording starts, falling = recording ends, bright pair = saved, low = error, single = cancel.
static const Tone CUE_LISTEN[] = {{660, 70}, {0, 20}, {990, 90}};
static const Tone CUE_STOP[] = {{990, 70}, {0, 20}, {660, 90}};
static const Tone CUE_SAVED[] = {{880, 80}, {0, 30}, {1320, 140}};
static const Tone CUE_ERROR[] = {{330, 220}};
static const Tone CUE_CANCEL[] = {{440, 160}};
#define CUE(name) playTones(name, sizeof(name) / sizeof(name[0]))
#else
#define CUE(name) ((void)0)
#endif

// ---- button --------------------------------------------------------------------------------------

static void serviceButton(uint32_t now) {
  static bool stable = false;
  static bool lastRaw = false;
  static uint32_t rawChangedAt = 0;
  static uint32_t pressedAt = 0;
  static bool longSent = false;
  const bool raw = digitalRead(PIN_BTN) == LOW;
  if (raw != lastRaw) {
    lastRaw = raw;
    rawChangedAt = now;
  }
  if (raw != stable && now - rawChangedAt >= DEBOUNCE_MS) {
    stable = raw;
    if (stable) {
      pressedAt = now;
      longSent = false;
    } else if (!longSent) {
      sendBtn(false);
    }
  }
  if (stable && !longSent && now - pressedAt >= LONG_MS) {
    longSent = true;
    sendBtn(true);
    CUE(CUE_CANCEL);
  }
}

// ---- host commands -------------------------------------------------------------------------------

static bool hostSeen = false;

static bool parseState(const char *s, BoxState &out) {
  static const char *NAMES[8] = {"idle", "listening", "thinking", "review", "saving", "saved", "warn", "error"};
  for (uint8_t i = 0; i < 8; i++) {
    if (strcmp(s, NAMES[i]) == 0) {
      out = (BoxState)i;
      return true;
    }
  }
  return false;
}

static void handleLine(const char *line, size_t len) {
  JsonDocument doc;
  if (deserializeJson(doc, line, len)) return;
  const char *t = doc["t"] | "";
  if (!*t) return;
  hostSeen = true;
  if (strcmp(t, "listen") == 0) {
    if (!listening) CUE(CUE_LISTEN);  // before the mic opens, so the cue is not recorded
    startListening();
  } else if (strcmp(t, "stop") == 0) {
    const bool was = listening;
    stopListening();
    if (was) CUE(CUE_STOP);
  } else if (strcmp(t, "show") == 0) {
    BoxState st;
    if (!parseState(doc["state"] | "", st)) return;  // unknown state: ignore
    cards.show(st, doc["title"] | "", doc["body"] | "");
    if (st == BoxState::Saved) CUE(CUE_SAVED);
    if (st == BoxState::Error) CUE(CUE_ERROR);
  }
}

static void serviceSerial() {
  static char rx[RX_MAX];
  static size_t rxLen = 0;
  static bool overflow = false;
  while (Serial.available() > 0) {
    const int c = Serial.read();
    if (c < 0) break;
    if (c == '\n') {
      if (!overflow && rxLen > 0) handleLine(rx, rxLen);
      rxLen = 0;
      overflow = false;
    } else if (c != '\r') {
      if (rxLen < RX_MAX) rx[rxLen++] = (char)c;
      else overflow = true;
    }
  }
}

// ---- entry points --------------------------------------------------------------------------------

void setup() {
  speakerPinsLow();
  pinMode(PIN_BTN, INPUT_PULLUP);
  pinMode(PIN_LED, OUTPUT);
  digitalWrite(PIN_LED, LOW);
  Serial.setTxBufferSize(8192);
  Serial.begin(BOX_BAUD);
  if (cards.begin()) cards.show(BoxState::Idle, "Aquí estoy", "Conecta la caja desde la web");
  sendHello();
}

void loop() {
  static uint32_t lastHello = 0;
  static bool wasConnected = false;
  const uint32_t now = millis();

  serviceSerial();
  serviceButton(now);
  serviceMic();
  cards.tick(now);

  const bool connected = (bool)Serial;
  if (connected && !wasConnected) sendHello();  // host just opened the port
  wasConnected = connected;
  if (!hostSeen && !listening && now - lastHello >= HELLO_REPEAT_MS) {
    lastHello = now;
    sendHello();  // the web may open the port after boot; repeat until it speaks
  }
  if (!listening) delay(2);
}
