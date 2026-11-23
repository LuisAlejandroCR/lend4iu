// cards.h: state cards with an always-living copper trace and framed review/balance amounts.
// Static text and amounts stay in PSRAM; continuous motion uses a 176x64 sprite every 40 ms at most.
// Listening sends the static frame in bands to leave time for microphone capture.
#pragma once
#include <Arduino.h>
#include <math.h>
#include <string.h>
#include "board_config.h"

// 1 = replace accented letters by ASCII before drawing (fallback if the font ever shows tofu on the real panel).
#ifndef LEND4IU_ASCII_ONLY
#define LEND4IU_ASCII_ONLY 0
#endif

constexpr size_t TITLE_MAX_CP = 18;  // code points, per protocol
constexpr size_t BODY_MAX_CP = 60;

enum class BoxState : uint8_t { Idle, Listening, Thinking, Review, Saving, Saved, Warn, Error };

struct Palette {
  uint32_t bg;
  uint32_t fg;
  uint32_t accent;
};

// Order matches BoxState. Contrast ratios (WCAG, fg/bg and accent/bg) are written in firmware/README.md.
constexpr Palette PALETTES[8] = {
    {0x1E2430, 0xF2F4F8, 0xE7B7A3},  // idle
    {0x1E2430, 0xF2F4F8, 0xE7B7A3},  // listening
    {0x1E2430, 0xF2F4F8, 0xE7B7A3},  // thinking
    {0x1E2430, 0xF2F4F8, 0xE7B7A3},  // review
    {0x1E2430, 0xF2F4F8, 0xE7B7A3},  // saving
    {0x1E2430, 0xF2F4F8, 0xACD5C1},  // saved
    {0x1E2430, 0xF2F4F8, 0xF5C39E},  // warn
    {0x1E2430, 0xF2F4F8, 0xFFC0B7},  // error
};

static inline lgfx::rgb888_t rgb(uint32_t c) {
  return lgfx::rgb888_t((c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF);
}

// Blend of two RGB888 colours; t = 0..255 is the weight of b.
static inline uint32_t mixRgb(uint32_t a, uint32_t b, uint8_t t) {
  uint32_t out = 0;
  for (int sh = 16; sh >= 0; sh -= 8) {
    const int ca = (a >> sh) & 0xFF, cb = (b >> sh) & 0xFF;
    out |= (uint32_t)(ca + (cb - ca) * t / 255) << sh;
  }
  return out;
}

// RMS (0..65535) to a 0..255 bar level on a log scale: ~80 (room noise floor) = 0, ~2900 (loud speech) = 255.
// Fixed-point log2 in Q8 (linear mantissa approximation), integer only.
static inline uint8_t levelFromRms(uint16_t rms) {
  if (rms < 2) return 0;
  const uint32_t x = rms;
  const int l = 31 - __builtin_clz(x);
  const int lg8 = (l << 8) + (int)(((x - (1u << l)) << 8) >> l);
  int v = (lg8 - 1613) * 255 / 1331;
  if (v < 0) v = 0;
  if (v > 255) v = 255;
  return (uint8_t)v;
}

// Copies at most maxCp UTF-8 code points of src into dst (always NUL-terminated, never cuts a sequence).
inline void utf8Truncate(const char *src, size_t maxCp, char *dst, size_t dstSize) {
  size_t o = 0, cp = 0;
  const unsigned char *p = (const unsigned char *)(src ? src : "");
  while (*p && cp < maxCp) {
    size_t len = (*p < 0x80) ? 1 : ((*p >> 5) == 0x6) ? 2 : ((*p >> 4) == 0xE) ? 3 : ((*p >> 3) == 0x1E) ? 4 : 1;
    if (o + len >= dstSize) break;
    for (size_t i = 0; i < len && p[i]; i++) dst[o++] = (char)p[i];
    p += len;
    cp++;
  }
  dst[o] = 0;
}

#if LEND4IU_ASCII_ONLY
// Latin-1 accents (U+00C0..U+00FF) to ASCII; inverted ? and ! are dropped.
inline void asciiFold(const char *src, char *dst, size_t dstSize) {
  static const char *MAP = "AAAAAAACEEEEIIIIDNOOOOOxOUUUUYTsaaaaaaaceeeeiiiidnooooo/ouuuuyty";
  size_t o = 0;
  const unsigned char *p = (const unsigned char *)src;
  while (*p && o + 1 < dstSize) {
    if (p[0] == 0xC2 && (p[1] == 0xBF || p[1] == 0xA1)) {
      p += 2;
    } else if (p[0] == 0xC3 && p[1] >= 0x80 && p[1] <= 0xBF) {
      dst[o++] = MAP[p[1] - 0x80];
      p += 2;
    } else {
      dst[o++] = (char)*p++;
    }
  }
  dst[o] = 0;
}
#endif

class Cards {
 public:
  bool begin() {
    tft_.init();
    tft_.setRotation(TFT_ROTATION);
    tft_.setColorDepth(16);
    w_ = tft_.width();
    h_ = tft_.height();
    canvas_.setColorDepth(16);
    canvas_.setPsram(psramFound());
    if (!canvas_.createSprite(w_, h_)) return false;
    part_.setColorDepth(16);
    part_.setPsram(false);
    ready_ = true;
    return true;
  }

  bool ready() const { return ready_; }

  // RMS of the last mic block (called from the capture loop; integer math only, no drawing).
  void setLevel(uint16_t rms) {
    const uint8_t v = levelFromRms(rms);
    if (v > peak_) peak_ = v;
  }

  void show(BoxState state, const char *titleIn, const char *bodyIn) {
    if (!ready_) return;
    moving_ = false;
    for (int i = 0; i < TRACE_POINTS; i++) from_[i] = trace_[i];
    pushRow_ = pushEnd_ = 0;
    const Palette &pal = PALETTES[(uint8_t)state];
    char title[TITLE_MAX_CP * 4 + 1];
    char body[BODY_MAX_CP * 4 + 1];
    utf8Truncate(titleIn, TITLE_MAX_CP, title, sizeof(title));
    utf8Truncate(bodyIn, BODY_MAX_CP, body, sizeof(body));
#if LEND4IU_ASCII_ONLY
    char tmp[sizeof(body)];
    asciiFold(title, tmp, sizeof(tmp));
    strlcpy(title, tmp, sizeof(title));
    asciiFold(body, tmp, sizeof(tmp));
    strlcpy(body, tmp, sizeof(body));
#endif
    char amount[24] = "";
    char hint[sizeof(body)] = "";
    bool framedAmount = false;
    if (state == BoxState::Review) {
      splitReviewHint(body, hint, sizeof(hint));
      framedAmount = takeAmount(body, amount, sizeof(amount));
    } else if (state == BoxState::Saved) {
      framedAmount = takeAmount(title, amount, sizeof(amount));
    }
    state_ = state;
    pal_ = pal;
    bg_ = rgb(pal.bg);
    lvl_ = 0;
    peak_ = 0;

    canvas_.fillScreen(bg_);
    canvas_.setTextColor(rgb(pal.fg), bg_);
    canvas_.setTextDatum(lgfx::top_center);

    // Title: largest of 28/24/20 that fits.
    const lgfx::U8g2font *tf[] = {&lgfx::fonts::lgfxJapanGothic_28, &lgfx::fonts::lgfxJapanGothic_24,
                                  &lgfx::fonts::lgfxJapanGothic_20};
    const lgfx::U8g2font *titleFont = tf[2];
    for (const lgfx::U8g2font *f : tf) {
      canvas_.setFont(f);
      if (canvas_.textWidth(title) <= w_ - 2 * MARGIN) {
        titleFont = f;
        break;
      }
    }
    canvas_.setFont(titleFont);
    canvas_.drawString(title, w_ / 2, MARGIN);
    int top = MARGIN + canvas_.fontHeight() + 12;
    const int traceY = h_ - HINT_H - TRACE_H - 8;
    const int bottom = traceY - 8;

    if (framedAmount) {
      drawAmountWindow(amount, top);
      top += AMOUNT_H + 8;
    }

    drawWrapped(body, top, bottom);

    if (hint[0]) drawHintStrip(hint);
    moving_ = setRegion((w_ - TRACE_W) / 2, traceY, TRACE_W, TRACE_H);

    const uint32_t now = millis();
    if (state == BoxState::Listening) {
      pushRow_ = 0;  // banded: tick() sends BAND_ROWS rows per loop, never a full frame while recording
      pushEnd_ = h_;
      tick(now);
      return;
    }
    canvas_.pushSprite(&tft_, 0, 0);
    animStart_ = now;
    lastFrame_ = 0;
    tick(now);
  }

  // Call every loop. Does at most one push of <= ~24 KB (~10 ms at 20 MHz); animation frames at most every 40 ms.
  void tick(uint32_t now) {
    if (!ready_) return;
    if (pushRow_ < pushEnd_) {
      int n = pushEnd_ - pushRow_;
      if (n > BAND_ROWS) n = BAND_ROWS;
      tft_.pushImage(0, pushRow_, w_, n, bufRow(pushRow_));
      pushRow_ += n;
      if (pushRow_ >= pushEnd_) {
        animStart_ = now;
        lastFrame_ = 0;
      }
      return;
    }
    if (!moving_) return;
    if (lastFrame_ != 0 && (int32_t)(now - lastFrame_) < FRAME_MS) return;
    lastFrame_ = now ? now : 1;
    const int32_t dt = (int32_t)(now - animStart_);
    frame(dt < 0 ? 0 : (uint32_t)dt);
  }

 private:
  static constexpr int MARGIN = 12;
  static constexpr int HINT_H = 36;
  static constexpr int MAX_LINES = 12;
  static constexpr size_t LINE_BYTES = 96;
  static constexpr int BAND_ROWS = 48;  // 48 x 240 x 2 = 23 KB = ~9 ms at 20 MHz
  static constexpr int FRAME_MS = 40;
  static constexpr int TRACE_W = 176;
  static constexpr int TRACE_H = 64;
  static constexpr int TRACE_POINTS = 49;
  static constexpr int AMOUNT_H = 64;
  static_assert(TRACE_W * TRACE_H * 2 <= 24 * 1024, "Trace push exceeds the microphone drawing budget");
  static_assert(240 * BAND_ROWS * 2 <= 24 * 1024, "Static band exceeds the microphone drawing budget");

  LGFX tft_;
  lgfx::LGFX_Sprite canvas_{&tft_};
  lgfx::LGFX_Sprite part_{&tft_};
  int w_ = 240, h_ = 320;
  bool ready_ = false;
  BoxState state_ = BoxState::Idle;
  Palette pal_ = PALETTES[0];
  lgfx::rgb888_t bg_;
  char lines_[MAX_LINES][LINE_BYTES];

  struct TracePoint { float x; float y; };
  bool moving_ = false, hasTrace_ = false;
  TracePoint trace_[TRACE_POINTS] = {}, from_[TRACE_POINTS] = {};
  uint32_t animStart_ = 0, lastFrame_ = 0;
  int pushRow_ = 0, pushEnd_ = 0;
  int rx_ = 0, ry_ = 0, rw_ = 0, rh_ = 0;  // motion region on screen (and size of part_)
  uint8_t peak_ = 0;
  float lvl_ = 0;

  const lgfx::swap565_t *bufRow(int row) { return (const lgfx::swap565_t *)canvas_.getBuffer() + (size_t)row * w_; }

  bool setRegion(int x, int y, int rw, int rh) {
    if (part_.width() != rw || part_.height() != rh) {
      part_.deleteSprite();
      part_.setPsram(false);
      if (!part_.createSprite(rw, rh)) {
        part_.setPsram(true);
        if (!part_.createSprite(rw, rh)) return false;
      }
    }
    rx_ = x;
    ry_ = y;
    rw_ = rw;
    rh_ = rh;
    return true;
  }

  // Copies the static card under the region into part_, so only the moving glyph is drawn per frame.
  void restore() { canvas_.pushSprite(&part_, -rx_, -ry_); }
  void flush() { part_.pushSprite(&tft_, rx_, ry_); }

  static float easeOut(float t) {
    if (t >= 1.0f) return 1.0f;
    const float u = 1.0f - t;
    return 1.0f - u * u * u;
  }

  void drawAmountWindow(const char *amount, int y) {
    const int width = w_ - 2 * MARGIN;
    canvas_.fillRoundRect(MARGIN, y, width, AMOUNT_H, 10, rgb(mixRgb(pal_.bg, pal_.accent, 100)));
    canvas_.fillRoundRect(MARGIN + 1, y + 1, width - 2, AMOUNT_H - 2, 9, rgb(mixRgb(pal_.bg, pal_.accent, 14)));
    const lgfx::U8g2font *fonts[] = {&lgfx::fonts::lgfxJapanGothic_40, &lgfx::fonts::lgfxJapanGothic_32,
                                    &lgfx::fonts::lgfxJapanGothic_28, &lgfx::fonts::lgfxJapanGothic_24,
                                    &lgfx::fonts::lgfxJapanGothic_20};
    for (const auto *font : fonts) {
      canvas_.setFont(font);
      if (canvas_.textWidth(amount) <= width - 16) break;
    }
    canvas_.setTextDatum(lgfx::middle_center);
    canvas_.setTextColor(rgb(pal_.accent));
    canvas_.drawString(amount, w_ / 2, y + AMOUNT_H / 2);
    canvas_.setTextColor(rgb(pal_.fg), bg_);
  }

  void drawHintStrip(const char *hint) {
    char first[BODY_MAX_CP * 4 + 1];
    strlcpy(first, hint, sizeof(first));
    char *second = strstr(first, ". ");
    if (!second) return;
    *second = 0;
    second += 2;
    const size_t len = strlen(second);
    if (len && second[len - 1] == '.') second[len - 1] = 0;
    canvas_.setFont(&lgfx::fonts::lgfxJapanGothic_20);
    canvas_.setTextDatum(lgfx::middle_center);
    canvas_.setTextColor(rgb(pal_.fg), bg_);
    canvas_.drawString(first, w_ / 4, h_ - HINT_H / 2 - 2);
    canvas_.drawString(second, w_ * 3 / 4, h_ - HINT_H / 2 - 2);
  }

  TracePoint tracePoint(float u, float seconds, uint32_t elapsed) const {
    const float pi = (float)M_PI;
    const float envelope = sinf(pi * u);
    TracePoint p = {12.0f + 152.0f * u, 34.0f};
    switch (state_) {
      case BoxState::Idle:
        p.y += envelope * (3.0f + sinf(seconds * 1.7f)) * sinf(u * pi * 2.0f - seconds * 0.7f);
        break;
      case BoxState::Listening:
        p.y += envelope * (2.0f + 18.0f * lvl_) * (sinf(u * 19.0f - seconds * 6.0f)
                                             + 0.3f * sinf(u * 37.0f + seconds * 4.0f));
        break;
      case BoxState::Thinking: {
        const float a = u * pi * 2.0f;
        p.x = 88.0f + 62.0f * sinf(a);
        p.y = 32.0f + 21.0f * sinf(2.0f * a + seconds * 1.6f);
        break;
      }
      case BoxState::Review:
      case BoxState::Saved: {
        const float a = u * pi * 2.0f;
        const float entry = elapsed >= 650 ? 1.0f : (float)elapsed / 650.0f;
        const float bloom = state_ == BoxState::Saved ? sinf(pi * entry) * 5.0f : 0.0f;
        const float rx = 48.0f + 3.0f * sinf(seconds * 1.2f) + bloom;
        const float ry = 16.0f + 2.0f * sinf(seconds * 1.7f);
        p.x = 88.0f + rx * cosf(a) + 4.0f * sinf(2.0f * a + seconds * 0.65f);
        p.y = 32.0f + ry * sinf(a) + 2.0f * sinf(3.0f * a - seconds * 0.8f);
        break;
      }
      case BoxState::Saving: {
        const float a = u * pi * 2.0f;
        p.x = 88.0f + 38.0f * cosf(a) + 5.0f * sinf(2.0f * a + seconds * 2.0f);
        p.y = 32.0f + 14.0f * sinf(a) + 4.0f * sinf(3.0f * a - seconds * 1.8f);
        break;
      }
      case BoxState::Warn:
        p.x += u > 0.5f ? 5.0f : -5.0f;
        p.y += envelope * 3.0f * sinf(u * 8.0f - seconds * 0.6f);
        break;
      case BoxState::Error:
        p.y += envelope * (4.0f + 1.5f * sinf(seconds * 0.7f)) * sinf(u * 11.0f - seconds * 0.5f);
        break;
    }
    return p;
  }

  void frame(uint32_t t) {
    if (state_ == BoxState::Listening) {
      const float target = (float)peak_ / 255.0f;
      peak_ = 0;
      lvl_ += (target - lvl_) * (target > lvl_ ? 0.7f : 0.2f);
    }
    const float blend = easeOut((float)t / 450.0f);
    const float seconds = (float)t / 1000.0f;
    for (int i = 0; i < TRACE_POINTS; i++) {
      const TracePoint target = tracePoint((float)i / (TRACE_POINTS - 1), seconds, t);
      if (!hasTrace_) from_[i] = target;
      trace_[i] = {from_[i].x + (target.x - from_[i].x) * blend,
                   from_[i].y + (target.y - from_[i].y) * blend};
    }
    hasTrace_ = true;
    restore();
    for (int layer = 0; layer < 2; layer++) {
      const auto color = rgb(layer == 0 ? mixRgb(pal_.bg, pal_.accent, 65) : pal_.accent);
      const float radius = layer == 0 ? 2.5f : 1.25f;
      for (int i = 1; i < TRACE_POINTS; i++) {
        if (state_ == BoxState::Warn && i == TRACE_POINTS / 2 + 1) continue;
        part_.drawWideLine(trace_[i - 1].x, trace_[i - 1].y, trace_[i].x, trace_[i].y, radius, color);
      }
    }
    flush();
  }

  static void splitReviewHint(char *body, char *hint, size_t hintSize) {
    char *suffix = strstr(body, ". Corto:");
    if (!suffix) suffix = strstr(body, ". Short:");
    if (!suffix || !strstr(suffix + 2, ". ")) return;
    strlcpy(hint, suffix + 2, hintSize);
    *suffix = 0;
  }

  static bool takeAmount(char *text, char *amount, size_t amountSize) {
    if (!extractAmount(text, amount, amountSize)) return false;
    char *start = strstr(text, amount);
    if (!start) return false;
    memmove(start, start + strlen(amount), strlen(start + strlen(amount)) + 1);
    size_t len = strlen(text);
    while (len && text[len - 1] == ' ') text[--len] = 0;
    return true;
  }

  // "$ 12.000" style amount: '$' followed by digits, dots, commas and at most one inner space.
  static bool extractAmount(const char *s, char *out, size_t outSize) {
    const char *d = strchr(s, '$');
    if (!d) return false;
    size_t o = 0;
    out[o++] = '$';
    const char *p = d + 1;
    bool digit = false;
    while (*p && o + 1 < outSize) {
      const char c = *p;
      if (c >= '0' && c <= '9') {
        digit = true;
        out[o++] = c;
      } else if ((c == '.' || c == ',') && digit) {
        out[o++] = c;
      } else if (c == ' ' && !digit && o == 1) {
        out[o++] = ' ';
      } else {
        break;
      }
      p++;
    }
    while (o > 1 && (out[o - 1] == '.' || out[o - 1] == ',' || out[o - 1] == ' ')) o--;
    out[o] = 0;
    return digit;
  }

  // Greedy word wrap with the current font. Returns the number of lines (words longer than a line are cut by code point).
  int wrap(const char *text, int maxW) {
    int n = 0;
    char cur[LINE_BYTES] = "";
    const char *p = text;
    while (*p) {
      while (*p == ' ') p++;
      if (!*p) break;
      const char *e = p;
      while (*e && *e != ' ') e++;
      char word[LINE_BYTES];
      size_t wl = (size_t)(e - p);
      if (wl >= sizeof(word)) wl = sizeof(word) - 1;
      memcpy(word, p, wl);
      word[wl] = 0;
      p = e;

      char cand[LINE_BYTES * 2];
      if (cur[0]) snprintf(cand, sizeof(cand), "%s %s", cur, word);
      else snprintf(cand, sizeof(cand), "%s", word);
      if (canvas_.textWidth(cand) <= maxW) {
        strlcpy(cur, cand, sizeof(cur));
        continue;
      }
      if (cur[0]) {
        if (n < MAX_LINES) strlcpy(lines_[n], cur, LINE_BYTES);
        n++;
        cur[0] = 0;
      }
      // word alone on a fresh line; cut it if it is still too wide
      char piece[LINE_BYTES];
      size_t cp = 0;
      strlcpy(piece, word, sizeof(piece));
      while (canvas_.textWidth(piece) > maxW && (cp = strlen(piece)) > 1) {
        size_t cut = cp - 1;
        while (cut > 0 && ((unsigned char)piece[cut] & 0xC0) == 0x80) cut--;
        piece[cut] = 0;
      }
      const size_t used = strlen(piece);
      strlcpy(cur, piece, sizeof(cur));
      if (used < strlen(word)) {
        if (n < MAX_LINES) strlcpy(lines_[n], cur, LINE_BYTES);
        n++;
        cur[0] = 0;
        // remainder is dropped: protocol caps body at 60 code points, so this only happens for pathological input
      }
    }
    if (cur[0]) {
      if (n < MAX_LINES) strlcpy(lines_[n], cur, LINE_BYTES);
      n++;
    }
    return n;
  }

  // Picks the largest body font whose wrapped text fits between top and bottom, then draws it centred.
  void drawWrapped(const char *text, int top, int bottom) {
    const lgfx::U8g2font *bf[] = {&lgfx::fonts::lgfxJapanGothic_32, &lgfx::fonts::lgfxJapanGothic_28,
                                  &lgfx::fonts::lgfxJapanGothic_24, &lgfx::fonts::lgfxJapanGothic_20};
    const int maxW = w_ - 2 * MARGIN;
    const int avail = bottom - top;
    int n = 0, lh = 0;
    for (size_t i = 0; i < 4; i++) {
      canvas_.setFont(bf[i]);
      n = wrap(text, maxW);
      lh = canvas_.fontHeight() + 4;
      if (n * lh <= avail || i == 3) break;
    }
    int rows = n < MAX_LINES ? n : MAX_LINES;
    if (lh > 0 && rows * lh > avail) rows = avail / lh;
    int y = top;
    canvas_.setTextDatum(lgfx::top_center);
    for (int i = 0; i < rows; i++) {
      canvas_.drawString(lines_[i], w_ / 2, y);
      y += lh;
    }
  }
};
