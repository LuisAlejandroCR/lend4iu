// cards.h: draws the hummingbird, localized host messages and framed ledger amounts.
// Static cards stay in PSRAM; animated transfers copy only the bird's previous and current bounds.
// Listening sends the static frame in bands to leave time for microphone capture.
#pragma once
#include <Arduino.h>
#include <math.h>
#include <string.h>
#include "ink_bird.h"

// 1 = replace accented letters by ASCII before drawing (fallback if the font ever shows tofu on the real panel).
#ifndef LEND4IU_ASCII_ONLY
#define LEND4IU_ASCII_ONLY 0
#endif

constexpr size_t TITLE_MAX_CP = 18;  // code points, per protocol
constexpr size_t BODY_MAX_CP = 60;

struct Palette {
  uint32_t bg;
  uint32_t fg;
  uint32_t accent;
};

// Order matches BoxState. Contrast ratios (WCAG, fg/bg and accent/bg) are written in firmware/README.md.
constexpr Palette PALETTES[8] = {
    {0x1E2430, 0xF2F4F8, 0xF1BC9F},  // idle
    {0x1E2430, 0xF2F4F8, 0xF1BC9F},  // listening
    {0x1E2430, 0xF2F4F8, 0xF1BC9F},  // thinking
    {0x1E2430, 0xF2F4F8, 0xF1BC9F},  // review
    {0x1E2430, 0xF2F4F8, 0xF1BC9F},  // saving
    {0x1E2430, 0xF2F4F8, 0xADD6C5},  // saved
    {0x1E2430, 0xF2F4F8, 0xF1BC9F},  // warn
    {0x1E2430, 0xF2F4F8, 0xFFC0B7},  // error
};

static inline lgfx::rgb888_t rgb(uint32_t c) {
  return lgfx::rgb888_t((c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF);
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
    if (!part_.createSprite(InkBird::WIDTH, InkBird::HEIGHT)) {
      part_.setPsram(true);
      if (!part_.createSprite(InkBird::WIDTH, InkBird::HEIGHT)) return false;
    }
    ready_ = true;
    return true;
  }

  bool ready() const { return ready_; }

  // RMS of the last mic block (called from the capture loop; integer math only, no drawing).
  void setLevel(uint16_t rms) {
    const uint8_t v = levelFromRms(rms);
    if (v > peak_) peak_ = v;
  }

  // Quiet = recording: static bands and the first bird frame still go out, later animation frames wait.
  void setQuiet(bool quiet) { quiet_ = quiet; }

  // True once after any SPI transfer to the panel; the capture loop drops the blocks recorded around it.
  bool takePushed() {
    const bool p = pushed_;
    pushed_ = false;
    return p;
  }

  void show(BoxState state, const char *titleIn, const char *bodyIn) {
    if (!ready_) return;
    bird_.start();
    previousBounds_ = {};
    dirty_ = {};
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

    const char *heading = title, *note = body, *footer = hint;
    if (state == BoxState::Idle && (!strcmp(title,"Lista") || !strcmp(title,"Ready"))) {
      const bool es = !strcmp(title,"Lista");
      heading = es ? "Aquí estoy" : "Ready";
      note = es ? "Tu libreta está lista." : "Your notebook is ready.";
      footer = body;
    } else if (state == BoxState::Listening && (!strcmp(title,"Escuchando") || !strcmp(title,"Listening"))) {
      const bool es = !strcmp(title,"Escuchando");
      heading = es ? "Te escucho" : "Listening";
      note = es ? "Cuéntame el movimiento." : "Tell me about the entry.";
      footer = body;
    } else if (state == BoxState::Thinking && !body[0] && (!strcmp(title,"Pensando…") || !strcmp(title,"Thinking…"))) {
      const bool es = !strcmp(title,"Pensando…");
      heading = es ? "Un momento…" : "One moment…";
      note = es ? "Preparo el borrador." : "Preparing the draft.";
      footer = es ? "Procesando la frase" : "Processing your words";
    } else if (state == BoxState::Saved && framedAmount && (!strcmp(title,"Saldo") || !strcmp(title,"Owes"))) {
      const bool es = !strcmp(title,"Saldo");
      heading = es ? "Anotado" : "Recorded";
      if (!body[0]) note = es ? "Saldo" : "Balance";
      footer = es ? "Pulsa para hablar" : "Press to speak";
    } else if (state == BoxState::Saving && !body[0] && (!strcmp(title,"Guardando…") || !strcmp(title,"Saving…"))) {
      footer = !strcmp(title,"Guardando…") ? "Esperando el registro" : "Waiting for the record";
    }
    if (!strcmp(footer,"Aprieta para hablar")) footer = "Pulsa para hablar";
    else if (!strcmp(footer,"Aprieta al terminar")) footer = "Pulsa al terminar";
    else if (!strcmp(footer,"Corto: sí. Largo: no.") || !strcmp(footer,"Corto: si. Largo: no.")) footer = "Corto: guardar. Largo: cancelar";
    else if (!strcmp(footer,"Short: yes. Long: no.")) footer = "Short: save. Long: cancel";

    canvas_.fillScreen(bg_);
    canvas_.setFont(&lgfx::fonts::lgfxJapanGothic_16);
    canvas_.setTextColor(rgb(pal.fg), bg_);
    canvas_.setTextDatum(lgfx::top_left);
    canvas_.drawString("lend4iu", MARGIN, 13);
    canvas_.setTextDatum(lgfx::top_right);
    canvas_.drawString("USB", w_-MARGIN, 13);
    canvas_.drawFastHLine(MARGIN, 40, w_-2*MARGIN, rgb(0x48505e));
    canvas_.setFont(&lgfx::fonts::lgfxJapanGothic_24);
    if (canvas_.textWidth(heading) > w_-2*MARGIN) canvas_.setFont(&lgfx::fonts::lgfxJapanGothic_20);
    if (canvas_.textWidth(heading) > w_-2*MARGIN) canvas_.setFont(&lgfx::fonts::lgfxJapanGothic_16);
    canvas_.setTextColor(rgb(pal.accent), bg_);
    canvas_.setTextDatum(lgfx::top_left);
    canvas_.drawString(heading, MARGIN, 52);
    if (framedAmount) drawAmountWindow(amount, 90);
    canvas_.setTextColor(rgb(pal.fg), bg_);
    const int noteEnd = drawWrapped(note, framedAmount ? 148 : 85, framedAmount);
    birdY_ = std::max(framedAmount ? 173 : 122, noteEnd+3);
    sceneScale_ = std::min(framedAmount ? .845f : 1.f, float(h_-41-birdY_)/InkBird::HEIGHT);
    canvas_.drawFastHLine(MARGIN,h_-40,w_-2*MARGIN,rgb(0x48505e));
    drawHintStrip(footer);
    const uint32_t now = millis();
    if (state == BoxState::Listening) {
      pushRow_ = 0;  // banded: tick() sends BAND_ROWS rows per loop, never a full frame while recording
      pushEnd_ = h_;
      tick(now);
      return;
    }
    canvas_.pushSprite(&tft_, 0, 0);
    pushed_ = true;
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
      pushed_ = true;
      pushRow_ += n;
      if (pushRow_ >= pushEnd_) {
        animStart_ = now;
        lastFrame_ = 0;
      }
      return;
    }
    if (dirty_.top < dirty_.bottom) {
      flushBirdBand();
      return;
    }
    if (lastFrame_ != 0 && (quiet_ || (int32_t)(now - lastFrame_) < FRAME_MS)) return;
    lastFrame_ = now ? now : 1;
    const int32_t dt = (int32_t)(now - animStart_);
    frame(dt < 0 ? 0 : (uint32_t)dt);
  }

 private:
  static constexpr int MARGIN = 16, AMOUNT_H = 56, MAX_LINES = 12;
  static constexpr size_t LINE_BYTES = BODY_MAX_CP * 4 + 1;
  static constexpr int BAND_ROWS = 48, FRAME_MS = 40;
  static constexpr int MAX_PUSH_BYTES = 24 * 1024;
  static_assert(240 * BAND_ROWS * 2 <= MAX_PUSH_BYTES, "Static band exceeds microphone budget");
  static_assert(MAX_PUSH_BYTES / (2 * InkBird::WIDTH) >= 1, "Bird row exceeds microphone budget");

  LGFX tft_;
  lgfx::LGFX_Sprite canvas_{&tft_};
  lgfx::LGFX_Sprite part_{&tft_};
  int w_ = 240, h_ = 320;
  bool ready_ = false, quiet_ = false, pushed_ = false;
  BoxState state_ = BoxState::Idle;
  Palette pal_ = PALETTES[0];
  lgfx::rgb888_t bg_;
  char lines_[MAX_LINES][LINE_BYTES];

  InkBird bird_;
  InkBird::Bounds previousBounds_, dirty_;
  uint32_t animStart_ = 0, lastFrame_ = 0;
  int pushRow_ = 0, pushEnd_ = 0, birdY_ = 122;
  uint8_t peak_ = 0;
  float lvl_ = 0, sceneScale_ = 1;

  const lgfx::swap565_t *bufRow(int row) { return (const lgfx::swap565_t *)canvas_.getBuffer() + (size_t)row * w_; }

  void flushBirdBand() {
    const int width = dirty_.right - dirty_.left;
    if (width <= 0) {
      dirty_ = {};
      return;
    }
    const int rows = std::min(dirty_.bottom-dirty_.top, MAX_PUSH_BYTES/(2*width));
    const int x = (w_-InkBird::WIDTH)/2;
    tft_.setClipRect(x+dirty_.left, birdY_+dirty_.top, width, rows);
    part_.pushSprite(&tft_,x,birdY_);
    pushed_ = true;
    tft_.clearClipRect();
    dirty_.top += rows;
  }

  void drawAmountWindow(const char *amount, int y) {
    const int width = w_ - 2 * MARGIN;
    canvas_.fillRoundRect(MARGIN, y, width, AMOUNT_H, 10, rgb(0x71645f));
    canvas_.fillRoundRect(MARGIN + 1, y + 1, width - 2, AMOUNT_H - 2, 9, rgb(0x282d37));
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
    const int room = w_ - 2 * MARGIN;
    canvas_.setFont(&lgfx::fonts::lgfxJapanGothic_16);
    canvas_.setTextColor(rgb(pal_.fg), bg_);
    canvas_.setTextDatum(lgfx::top_left);
    if (!second) {
      if (canvas_.textWidth(first) > room) canvas_.setFont(&lgfx::fonts::lgfxJapanGothic_12);
      canvas_.drawString(first, MARGIN, h_-29);
      return;
    }
    *second = 0;
    second += 2;
    const size_t len = strlen(second);
    if (len && second[len - 1] == '.') second[len - 1] = 0;
    // Both halves on one row when they fit with a 12 px gap; otherwise stacked, keeping the 16 px font.
    const bool oneRow = canvas_.textWidth(first) + canvas_.textWidth(second) + 12 <= room;
    canvas_.drawString(first, MARGIN, oneRow ? h_-29 : h_-37);
    canvas_.setTextDatum(oneRow ? lgfx::top_right : lgfx::top_left);
    canvas_.drawString(second, oneRow ? w_-MARGIN : MARGIN, oneRow ? h_-29 : h_-19);
  }

  void frame(uint32_t elapsed) {
    if (state_ == BoxState::Listening) {
      const float target = peak_ / 255.f;
      peak_ = 0;
      lvl_ += (target-lvl_) * (target > lvl_ ? .7f : .2f);
    }
    part_.fillScreen(bg_);
    dirty_ = bird_.draw(part_,state_,elapsed,lvl_,sceneScale_);
    const InkBird::Bounds current = dirty_;
    dirty_.include(previousBounds_);
    previousBounds_ = current;  // the next tick() pushes it: rasterizing and SPI never share one loop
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

  int drawWrapped(const char *text, int top, bool centered) {
    canvas_.setFont(&lgfx::fonts::lgfxJapanGothic_16);
    const int count = std::min(wrap(text,w_-2*MARGIN),MAX_LINES);
    canvas_.setTextDatum(centered ? lgfx::top_center : lgfx::top_left);
    for (int i=0; i<count; ++i) {
      canvas_.drawString(lines_[i],centered ? w_/2 : MARGIN,top);
      top += canvas_.fontHeight()+1;
    }
    return top;
  }
};
