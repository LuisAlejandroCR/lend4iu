// cards.h: full-screen state cards for the lend4iu box (idle, listening, thinking, review, saving, saved, warn, error).
// Draws into a PSRAM back buffer and pushes the whole frame at once (no flicker); UTF-8 Spanish accents via lgfxJapanGothic.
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
  uint32_t accent;  // title rule, amount, pulse dot; always a high-contrast colour against bg
};

// Order matches BoxState. Contrast ratios (WCAG, fg/bg and accent/bg) are written in firmware/README.md.
constexpr Palette PALETTES[8] = {
    {0x1E2430, 0xF2F4F8, 0x9DB4D6},  // idle: neutral dark
    {0x0B3D91, 0xFFFFFF, 0xFFFFFF},  // listening: blue
    {0x2A1F4D, 0xFFFFFF, 0xFFD54A},  // thinking: dark indigo
    {0x10151F, 0xFFFFFF, 0xFFD54A},  // review: near black, amount in amber
    {0x0F3B46, 0xFFFFFF, 0xFFFFFF},  // saving: dark teal
    {0x0B5D1E, 0xFFFFFF, 0xFFFFFF},  // saved: dark green
    {0xFFC107, 0x1A1A1A, 0x1A1A1A},  // warn: yellow / near black
    {0xB00020, 0xFFFFFF, 0xFFFFFF},  // error: red / white
};

static inline lgfx::rgb888_t rgb(uint32_t c) {
  return lgfx::rgb888_t((c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF);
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
    pulse_.setColorDepth(16);
    pulse_.setPsram(false);
    if (!pulse_.createSprite(PULSE_BOX, PULSE_BOX)) return false;
    ready_ = true;
    return true;
  }

  bool ready() const { return ready_; }

  void show(BoxState state, const char *titleIn, const char *bodyIn) {
    if (!ready_) return;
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
    state_ = state;
    bg_ = rgb(pal.bg);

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
    const int ruleY = MARGIN + canvas_.fontHeight() + 4;
    canvas_.fillRect(MARGIN, ruleY, w_ - 2 * MARGIN, 3, rgb(pal.accent));

    int top = ruleY + 12;
    int bottom = h_ - MARGIN;
    if (state == BoxState::Listening) bottom = h_ - PULSE_BOX - 4;
    if (state == BoxState::Thinking) bottom = h_ - 40;

    // Review: the amount is shown large on its own line.
    char amount[24];
    if (state == BoxState::Review && extractAmount(body, amount, sizeof(amount))) {
      canvas_.setTextColor(rgb(pal.accent), bg_);
      const lgfx::U8g2font *big = &lgfx::fonts::lgfxJapanGothic_40;
      canvas_.setFont(big);
      if (canvas_.textWidth(amount) > w_ - 2 * MARGIN) {
        big = &lgfx::fonts::lgfxJapanGothic_32;
        canvas_.setFont(big);
      }
      canvas_.drawString(amount, w_ / 2, top);
      top += canvas_.fontHeight() + 6;
      canvas_.setTextColor(rgb(pal.fg), bg_);
    }

    drawWrapped(body, top, bottom);

    if (state == BoxState::Thinking) {
      for (int i = 0; i < 3; i++) canvas_.fillCircle(w_ / 2 - 28 + i * 28, h_ - 22, 8, rgb(pal.accent));
    }

    canvas_.pushSprite(&tft_, 0, 0);
    pulseAt_ = 0;
    if (state == BoxState::Listening) tick(millis());
  }

  // Call often; animates the pulsing dot while listening (small sprite push, no full redraw).
  void tick(uint32_t now) {
    if (!ready_ || state_ != BoxState::Listening) return;
    if (pulseAt_ != 0 && now - pulseAt_ < 80) return;
    pulseAt_ = now ? now : 1;
    const float phase = (float)(now % 1200) / 1200.0f;
    const float k = 0.5f + 0.5f * sinf(phase * 2.0f * (float)M_PI);
    const int r = 12 + (int)(k * 14.0f);
    pulse_.fillScreen(bg_);
    pulse_.fillCircle(PULSE_BOX / 2, PULSE_BOX / 2, r, rgb(PALETTES[(uint8_t)BoxState::Listening].accent));
    pulse_.pushSprite(&tft_, (w_ - PULSE_BOX) / 2, h_ - PULSE_BOX - 2);
  }

 private:
  static constexpr int MARGIN = 12;
  static constexpr int PULSE_BOX = 64;
  static constexpr int MAX_LINES = 12;
  static constexpr size_t LINE_BYTES = 96;

  LGFX tft_;
  lgfx::LGFX_Sprite canvas_{&tft_};
  lgfx::LGFX_Sprite pulse_{&tft_};
  int w_ = 320, h_ = 240;
  bool ready_ = false;
  BoxState state_ = BoxState::Idle;
  lgfx::rgb888_t bg_;
  uint32_t pulseAt_ = 0;
  char lines_[MAX_LINES][LINE_BYTES];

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
