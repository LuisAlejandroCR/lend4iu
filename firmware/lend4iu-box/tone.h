// tone.h: one step of a speaker cue (frequency and duration) for the lend4iu box.
// Lives in a header because the Arduino builder emits function prototypes above types declared in the .ino.
#pragma once
#include <stdint.h>

struct Tone {
  uint16_t hz;  // 0 = silence
  uint16_t ms;
};
