// cards.h: full-screen state cards for the lend4iu box (idle, listening, thinking, review, saving, saved, warn, error).
// Static frame in a PSRAM sprite, per-state procedural motion through one small RAM sprite (<= 24 KB per push, every 40 ms);
// Listening never gets a full-frame push (banded), so the mic DMA ring is never starved. UTF-8 Spanish via lgfxJapanGothic.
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
  uint32_t accent;  // title rule, amount, motion glyphs; always a high-contrast colour against bg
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

enum class Anim : uint8_t { None, Breath, Meter, Pencil, Count, Spin, Check, Slide, Shake };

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
    anim_ = Anim::None;  // a new card cancels any motion in progress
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
    const int ruleY = MARGIN + canvas_.fontHeight() + 4;
    canvas_.fillRect(MARGIN, ruleY, w_ - 2 * MARGIN, 3, rgb(pal.accent));
    bodyTop_ = ruleY + 4;

    int top = ruleY + 12;
    int bottom = h_ - MARGIN;
    Anim want = Anim::None;
    switch (state) {
      case BoxState::Idle:
        bottom = h_ - 76;
        want = Anim::Breath;
        drawRuledLines(top, bottom);
        break;
      case BoxState::Listening:
        bottom = h_ - 76;
        want = Anim::Meter;
        break;
      case BoxState::Thinking:
        bottom = h_ - 72;
        want = Anim::Pencil;
        break;
      case BoxState::Review:
        bottom = h_ - HINT_H - 4;
        break;
      case BoxState::Saving:
        bottom = h_ - 76;
        want = Anim::Spin;
        break;
      case BoxState::Saved:
        bottom = h_ - 92;
        want = Anim::Check;
        break;
      case BoxState::Warn:
        want = Anim::Slide;
        break;
      case BoxState::Error:
        want = Anim::Shake;
        break;
    }

    // Review: the amount is shown large on its own line (counted up when it is a plain "$ 12.000").
    char amount[24];
    amount[0] = 0;
    if (state == BoxState::Review && extractAmount(body, amount, sizeof(amount))) {
      const lgfx::U8g2font *big = &lgfx::fonts::lgfxJapanGothic_40;
      canvas_.setFont(big);
      if (canvas_.textWidth(amount) > w_ - 2 * MARGIN) {
        big = &lgfx::fonts::lgfxJapanGothic_32;
        canvas_.setFont(big);
      }
      const int ah = canvas_.fontHeight();
      amountFont_ = big;
      if (parseAmount(amount)) {
        amountY_ = top;
        amountH_ = ah;
        want = Anim::Count;
      } else {
        drawAmountStatic(amount, top);
      }
      top += ah + 6;
    }

    drawWrapped(body, top, bottom);

    if (state == BoxState::Review) drawHintStrip();
    if (state == BoxState::Thinking) {
      canvas_.drawFastHLine((w_ - 200) / 2, h_ - 68 + 38, 200, rgb(mixRgb(pal.bg, pal.fg, 70)));
    }

    // Motion region (one small RAM sprite per state; every push is <= 24 KB).
    switch (want) {
      case Anim::Breath:
      case Anim::Spin:
        if (!setRegion((w_ - 64) / 2, h_ - 72, 64, 64)) want = Anim::None;
        break;
      case Anim::Meter:
        if (!setRegion((w_ - 176) / 2, h_ - 72, 176, 64)) want = Anim::None;
        break;
      case Anim::Pencil:
        if (!setRegion((w_ - 200) / 2, h_ - 68, 200, 56)) want = Anim::None;
        break;
      case Anim::Check:
        if (!setRegion((w_ - 96) / 2, h_ - 88, 96, 80)) want = Anim::None;
        break;
      case Anim::Count:
        if (!setRegion(0, amountY_, w_, amountH_ + 2)) {
          want = Anim::None;
          drawAmountStatic(amount, amountY_);
        }
        break;
      default:
        break;
    }

    const uint32_t now = millis();
    if (state == BoxState::Listening) {
      pushRow_ = 0;  // banded: tick() sends BAND_ROWS rows per loop, never a full frame while recording
      pushEnd_ = h_;
      anim_ = want;
      tick(now);
      return;
    }
    if (state == BoxState::Warn) {
      // Title part now, the body slides in afterwards (tick); the rest of the screen is cleared to the card colour.
      tft_.pushImage(0, 0, w_, bodyTop_, bufRow(0));
      tft_.fillRect(0, bodyTop_, w_, h_ - bodyTop_, bg_);
    } else {
      canvas_.pushSprite(&tft_, 0, 0);
    }
    anim_ = want;
    animStart_ = now;
    lastFrame_ = 0;
    prevDy_ = SLIDE_PX;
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
    if (anim_ == Anim::None) return;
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
  static constexpr int SLIDE_PX = 20;

  LGFX tft_;
  lgfx::LGFX_Sprite canvas_{&tft_};
  lgfx::LGFX_Sprite part_{&tft_};
  int w_ = 240, h_ = 320;
  bool ready_ = false;
  BoxState state_ = BoxState::Idle;
  Palette pal_ = PALETTES[0];
  lgfx::rgb888_t bg_;
  char lines_[MAX_LINES][LINE_BYTES];

  Anim anim_ = Anim::None;
  uint32_t animStart_ = 0, lastFrame_ = 0;
  int pushRow_ = 0, pushEnd_ = 0;
  int rx_ = 0, ry_ = 0, rw_ = 0, rh_ = 0;  // motion region on screen (and size of part_)
  int bodyTop_ = 0, contentEnd_ = 0, prevDy_ = 0;
  uint8_t peak_ = 0;
  float lvl_ = 0;
  uint64_t amountVal_ = 0;
  bool amountSpace_ = false;
  int amountY_ = 0, amountH_ = 0;
  const lgfx::U8g2font *amountFont_ = &lgfx::fonts::lgfxJapanGothic_40;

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

  void drawAmountStatic(const char *amount, int y) {
    canvas_.setFont(amountFont_);
    canvas_.setTextDatum(lgfx::top_center);
    canvas_.setTextColor(rgb(pal_.accent), bg_);
    canvas_.drawString(amount, w_ / 2, y);
    canvas_.setTextColor(rgb(pal_.fg), bg_);
  }

  // Notebook look for idle: 3-4 thin rules a little lighter than the background, behind the body text.
  void drawRuledLines(int top, int bottom) {
    const lgfx::rgb888_t c = rgb(mixRgb(pal_.bg, 0xFFFFFF, 22));
    int n = 0;
    for (int y = top + 34; y < bottom && n < 4; y += 38, n++) canvas_.drawFastHLine(MARGIN, y, w_ - 2 * MARGIN, c);
  }

  // Review: "corto" (short press) and "largo" (long press) button glyphs in the bottom strip.
  void drawHintStrip() {
    canvas_.setFont(&lgfx::fonts::lgfxJapanGothic_20);
    const int pillS = 22, pillL = 44, pillH = 14, gap = 6, between = 14;
    const int t1 = canvas_.textWidth("corto"), t2 = canvas_.textWidth("largo");
    const int total = pillS + gap + t1 + between + pillL + gap + t2;
    int x = (w_ - total) / 2;
    const int cy = h_ - HINT_H / 2 - 2;
    canvas_.setTextDatum(lgfx::middle_left);
    canvas_.setTextColor(rgb(pal_.fg), bg_);
    canvas_.fillRoundRect(x, cy - pillH / 2, pillS, pillH, pillH / 2, rgb(pal_.accent));
    x += pillS + gap;
    canvas_.drawString("corto", x, cy);
    x += t1 + between;
    canvas_.fillRoundRect(x, cy - pillH / 2, pillL, pillH, pillH / 2, rgb(pal_.accent));
    x += pillL + gap;
    canvas_.drawString("largo", x, cy);
    canvas_.setTextDatum(lgfx::top_center);
  }

  // One animation frame; every finite case ends on a clean static frame (anim_ = None).
  void frame(uint32_t t) {
    const lgfx::rgb888_t accent = rgb(pal_.accent);
    switch (anim_) {
      case Anim::Breath: {
        restore();
        const float k = 0.5f - 0.5f * cosf(2.0f * (float)M_PI * (float)(t % 2000) / 2000.0f);
        const int cx = rw_ / 2, cy = rh_ / 2;
        const lgfx::rgb888_t ring = rgb(mixRgb(pal_.bg, pal_.accent, 110));
        part_.fillCircle(cx, cy, 8 + (int)(k * 12.0f + 0.5f), accent);
        part_.drawCircle(cx, cy, 28, ring);
        part_.drawCircle(cx, cy, 29, ring);
        flush();
        break;
      }
      case Anim::Meter: {
        const float tgt = (float)peak_ / 255.0f;
        peak_ = 0;
        lvl_ += (tgt - lvl_) * (tgt > lvl_ ? 0.7f : 0.2f);  // fast attack, slower release
        restore();
        constexpr int N = 9, BW = 12, GAP = 8, MINH = 8;
        const int x0 = (rw_ - (N * BW + (N - 1) * GAP)) / 2;
        const int maxH = rh_ - 4;
        for (int i = 0; i < N; i++) {
          const float d = (float)(i - 4) / 4.0f;
          const float env = 0.6f + 0.4f * cosf(d * (float)M_PI * 0.5f);
          const float wob = 0.78f + 0.22f * sinf((float)t * 0.0065f * (1.0f + 0.13f * (float)i) + (float)i * 0.9f);
          float v = lvl_ * 1.2f * env * wob;
          if (v > 1.0f) v = 1.0f;
          const int hgt = MINH + (int)((float)(maxH - MINH) * v);
          part_.fillRoundRect(x0 + i * (BW + GAP), (rh_ - hgt) / 2, BW, hgt, BW / 2, accent);
        }
        flush();
        break;
      }
      case Anim::Pencil: {
        restore();
        const uint32_t p = t % 1400;  // 1.2 s of writing, 0.2 s hold with the line complete
        const int span = rw_ - 22;
        const int head = p >= 1200 ? span : (int)((uint32_t)span * p / 1200);
        const int ly = 38;
        for (int x = 0; x < head; x += 16) {
          const int dw = (head - x) < 10 ? (head - x) : 10;
          part_.fillRect(x, ly - 1, dw, 3, accent);
        }
        const int wob = (int)(2.0f * sinf((float)t * 0.03f));
        part_.drawWideLine(head, ly + wob, head + 16, ly - 16 + wob, 3.0f, rgb(pal_.fg));
        part_.fillCircle(head, ly + wob, 2, accent);
        flush();
        break;
      }
      case Anim::Count: {
        const bool done = t >= 500;
        const uint64_t v = done ? amountVal_ : (uint64_t)((double)amountVal_ * easeOut((float)t / 500.0f));
        char s[28];
        formatAmount(v, s, sizeof(s));
        restore();
        part_.setFont(amountFont_);
        part_.setTextDatum(lgfx::top_center);
        part_.setTextColor(accent);
        part_.drawString(s, rw_ / 2, 0);
        flush();
        if (done) anim_ = Anim::None;
        break;
      }
      case Anim::Spin: {
        restore();
        const int c = rw_ / 2;
        part_.fillArc(c, c, 20, 26, 0.0f, 360.0f, rgb(mixRgb(pal_.bg, pal_.accent, 60)));
        const float a = (float)(t % 900) * 360.0f / 900.0f;
        part_.fillArc(c, c, 20, 26, a, a + 100.0f, accent);
        flush();
        break;
      }
      case Anim::Check: {
        const bool done = t >= 350;
        restore();
        const float f = done ? 1.0f : (float)t / 350.0f;
        const int x0 = 14, y0 = 42, x1 = 36, y1 = 64, x2 = 84, y2 = 16;
        const float cut = 0.31f;  // share of the time spent on the short stroke (proportional to its length)
        part_.fillCircle(x0, y0, 3, accent);
        if (f < cut) {
          const float k = f / cut;
          const int ex = x0 + (int)((float)(x1 - x0) * k), ey = y0 + (int)((float)(y1 - y0) * k);
          part_.drawWideLine(x0, y0, ex, ey, 3.0f, accent);
          part_.fillCircle(ex, ey, 3, accent);
        } else {
          part_.drawWideLine(x0, y0, x1, y1, 3.0f, accent);
          const float k = (f - cut) / (1.0f - cut);
          const int ex = x1 + (int)((float)(x2 - x1) * k), ey = y1 + (int)((float)(y2 - y1) * k);
          part_.fillCircle(x1, y1, 3, accent);
          part_.drawWideLine(x1, y1, ex, ey, 3.0f, accent);
          part_.fillCircle(ex, ey, 3, accent);
        }
        flush();
        if (done) anim_ = Anim::None;
        break;
      }
      case Anim::Slide: {
        // Body slides up 20 px over 200 ms; rows come straight from the static canvas (contiguous), no sprite needed.
        const bool done = t >= 200;
        const int dy = done ? 0 : (int)((float)SLIDE_PX * (1.0f - easeOut((float)t / 200.0f)) + 0.5f);
        int end = contentEnd_ < h_ ? contentEnd_ : h_;
        if (end <= bodyTop_) end = bodyTop_ + 1;
        int n = end - bodyTop_;
        if (bodyTop_ + dy + n > h_) n = h_ - bodyTop_ - dy;
        const int clearTo = (end + prevDy_ < h_) ? end + prevDy_ : h_;
        if (clearTo > end + dy) tft_.fillRect(0, end + dy, w_, clearTo - (end + dy), bg_);
        if (n > 0) tft_.pushImage(0, bodyTop_ + dy, w_, n, bufRow(bodyTop_));
        prevDy_ = dy;
        if (done) anim_ = Anim::None;
        break;
      }
      case Anim::Shake: {
        // +-6 px, 3 cycles over 300 ms, decaying; only the rows that hold content are pushed.
        const bool done = t >= 300;
        const float k = done ? 1.0f : (float)t / 300.0f;
        const int dx = done ? 0 : (int)lroundf(6.0f * sinf(2.0f * (float)M_PI * 3.0f * k) * (1.0f - 0.5f * k));
        const int rows = contentEnd_ < h_ ? contentEnd_ : h_;
        tft_.setClipRect(0, 0, w_, rows);
        if (dx > 0) tft_.fillRect(0, 0, dx, rows, bg_);
        else if (dx < 0) tft_.fillRect(w_ + dx, 0, -dx, rows, bg_);
        canvas_.pushSprite(&tft_, dx, 0);
        tft_.clearClipRect();
        if (done) anim_ = Anim::None;
        break;
      }
      default:
        anim_ = Anim::None;
        break;
    }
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

  // Reads the integer value of an extracted amount; false when it is not plain Colombian grouping (then drawn static).
  bool parseAmount(const char *a) {
    amountSpace_ = a[1] == ' ';
    uint64_t v = 0;
    int digits = 0;
    for (const char *p = a + 1; *p; p++) {
      if (*p == ',') return false;
      if (*p >= '0' && *p <= '9') {
        v = v * 10 + (uint64_t)(*p - '0');
        if (++digits > 12) return false;
      }
    }
    char chk[28];
    amountVal_ = v;
    formatAmount(v, chk, sizeof(chk));
    return strcmp(chk, a) == 0;
  }

  // "$ 12.000": thousands dots, with the same "$" or "$ " prefix as the source text.
  void formatAmount(uint64_t v, char *out, size_t outSize) const {
    char digits[24];
    int n = 0;
    do {
      digits[n++] = (char)('0' + (int)(v % 10));
      v /= 10;
    } while (v > 0 && n < 23);
    size_t o = 0;
    out[o++] = '$';
    if (amountSpace_) out[o++] = ' ';
    for (int i = n - 1; i >= 0 && o + 2 < outSize; i--) {
      out[o++] = digits[i];
      if (i > 0 && i % 3 == 0) out[o++] = '.';
    }
    out[o] = 0;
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
    contentEnd_ = y + 4 < h_ ? y + 4 : h_;
  }
};
