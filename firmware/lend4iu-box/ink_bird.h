// ink_bird.h: rasterizes the approved copper hummingbird from six quadratic ink paths plus an eye.
// Body and wing poses are interpolated independently of the display and audio transport.
#pragma once
#include <algorithm>
#include "board_config.h"
#include <math.h>

enum class BoxState : uint8_t { Idle, Listening, Thinking, Review, Saving, Saved, Warn, Error };

class InkBird {
 public:
  static constexpr int WIDTH = 200, HEIGHT = 124;
  struct Bounds {
    int left = WIDTH, top = HEIGHT, right = 0, bottom = 0;
    void include(const Bounds &b) {
      left = std::min(left, b.left); top = std::min(top, b.top);
      right = std::max(right, b.right); bottom = std::max(bottom, b.bottom);
    }
  };

  void start() { from_ = pose_; }

  Bounds draw(lgfx::LGFX_Sprite &sprite, BoxState state, uint32_t elapsed, float level, float sceneScale) {
    const float t = elapsed * .001f;
    Pose p = target(state, t, level);
    if (hasPose_ && elapsed < 220) {
      const float rest = 1 - elapsed / 220.f;
      const float w = 1 - rest * rest * rest;
      p = {blend(from_.x,p.x,w), blend(from_.y,p.y,w), blend(from_.tilt,p.tilt,w),
           blend(from_.wing,p.wing,w), blend(from_.fold,p.fold,w), blend(from_.scale,p.scale,w)};
    }
    hasPose_ = true;
    pose_ = p;
    const float s = p.scale * sceneScale;
    const float c = s * cosf(p.tilt), n = s * sinf(p.tilt);
    const Transform body = {c,-n,n,c, WIDTH/2.f + (p.x-WIDTH/2.f)*sceneScale,p.y*sceneScale};
    const Transform back = wingTransform(body, p.wing+.45f, p.fold*.82f);
    const Transform front = wingTransform(body, p.wing, p.fold);
    Bounds bounds;
    paint(sprite, bounds, back, {-7,7}, WING, 0xb98479);
    paint(sprite, bounds, body, {-9,10}, TAIL, 0xce987f);
    paint(sprite, bounds, body, {-5,14}, TAIL_LINE, 0x825c59, 1.15f*s);
    paint(sprite, bounds, body, {-20,23}, BODY, 0xf2bd9d);
    paint(sprite, bounds, body, {33,-13}, THROAT, state == BoxState::Saved ? 0xadd6c5 : 0xffddae);
    drawEye(sprite, body.map(EYE));
    paint(sprite, bounds, front, {-7,7}, WING, 0xedaa86);
    paint(sprite, bounds, front, {-9,7}, QUILL, 0x925b52, 1.25f*s);
    bounds.left = std::max(0,bounds.left); bounds.top = std::max(0,bounds.top);
    bounds.right = std::min(WIDTH,bounds.right); bounds.bottom = std::min(HEIGHT,bounds.bottom);
    return bounds;
  }

 private:
  struct Pose { float x,y,tilt,wing,fold,scale; };
  struct Point { float x,y; };
  struct Curve { int8_t cx,cy,x,y; };
  struct Transform {
    float a,b,c,d,x,y;
    Point map(Point p) const { return {a*p.x+b*p.y+x,c*p.x+d*p.y+y}; }
  };
  Pose pose_{}, from_{};
  bool hasPose_ = false;
  static float blend(float a,float b,float w) { return a+(b-a)*w; }

  static Pose target(BoxState state, float t, float level) {
    const float breath = sinf(2*t);
    switch (state) {
      case BoxState::Listening: {
        const float lean = (1-cosf(std::min(t/.6f,1.f)*M_PI))*.5f;
        return {93+7*lean+2*breath,60+2*breath,-.14f-.07f*lean,.14f+(.34f+.05f*level)*sinf(9*t),1,1};
      }
      case BoxState::Thinking: return {94+12*breath,62+5*sinf(4*t),-.08f+.14f*cosf(2*t),.12f+.33f*sinf(6*t),1,1};
      case BoxState::Review: return {104,64+breath,-.69f+.024f*breath,-.69f+.035f*breath,.82f,.82f};
      case BoxState::Saving: return {94,67+breath,.18f,-.87f+.08f*breath,.73f,.88f};
      case BoxState::Saved: {
        const float hop = t < .84f ? sinf(M_PI*t/.84f) : 0;
        return {98+6*hop,67-16*hop+breath,.03f-.35f*hop,-.70f+1.23f*hop,.80f+.20f*hop,.87f};
      }
      case BoxState::Warn: {
        const float cycle = fmodf(t,3);
        const float tip = std::max(0.f,1-fabsf(cycle-.52f)/.4f)+.55f*std::max(0.f,1-fabsf(cycle-1.45f)/.3f);
        return {91,65+breath,-.32f+.48f*tip,-.44f,.85f,1};
      }
      case BoxState::Error: return {92,69+breath,.38f+.025f*breath,-.94f,.7f,1};
      default: return {94,69+breath,.12f,-.77f,.77f,1};
    }
  }

  static Transform wingTransform(const Transform &body, float angle, float fold) {
    const float c = cosf(angle), s = sinf(angle);
    const Point hinge = body.map({-7,7});
    Transform w{(body.a*c+body.b*s)*fold,-body.a*s+body.b*c,
                (body.c*c+body.d*s)*fold,-body.c*s+body.d*c,0,0};
    w.x = hinge.x+7*w.a-7*w.b; w.y = hinge.y+7*w.c-7*w.d;
    return w;
  }

  inline static constexpr Curve TAIL[] = {{-24,26,-50,38},{-28,35,-10,23},{-28,38,-37,43},{-13,37,1,15}};
  inline static constexpr Curve BODY[] = {{-15,7,-4,1},{6,-4,14,-14},{20,-25,29,-22},{35,-21,37,-16},
    {66,-22,66,-22},{54,-18,37,-13},{32,-12,29,-3},{25,10,12,16},{2,22,-20,23}};
  inline static constexpr Curve THROAT[] = {{29,-11,26,-3},{21,8,10,13},{21,2,21,-4},{22,-10,33,-13}};
  inline static constexpr Curve WING[] = {{-12,-7,-25,-20},{-38,-35,-54,-45},{-48,-21,-34,-8},
    {-42,-13,-46,-17},{-33,3,-16,9},{-12,11,-7,7}};
  inline static constexpr Curve QUILL[] = {{-27,-9,-48,-37}}, TAIL_LINE[] = {{-23,29,-42,35}};
  inline static constexpr Point EYE = {30,-17.5f};

  // Plain black 4 px round eye dot (4x4 with clipped corners); stays inside the head bounds already painted.
  static void drawEye(lgfx::LGFX_Sprite &sprite, Point eye) {
    const int x = int(lroundf(eye.x)), y = int(lroundf(eye.y));
    const lgfx::rgb888_t ink(20,16,16);
    sprite.fillRect(x-1, y-2, 2, 4, ink);
    sprite.fillRect(x-2, y-1, 4, 2, ink);
  }

  template<size_t N>
  static void paint(lgfx::LGFX_Sprite &sprite, Bounds &bounds, const Transform &transform, Point start,
                    const Curve (&curves)[N], uint32_t color, float stroke = 0) {
    constexpr int steps = 5;
    constexpr size_t count = 1 + N*steps;
    Point points[count];
    points[0] = transform.map(start);
    size_t i = 1;
    for (const Curve &curve : curves) {
      for (int j=1; j<=steps; ++j) {
        const float t = float(j)/steps, u = 1-t;
        points[i++] = transform.map({u*u*start.x+2*u*t*curve.cx+t*t*curve.x,
                                     u*u*start.y+2*u*t*curve.cy+t*t*curve.y});
      }
      start = {float(curve.x),float(curve.y)};
    }
    Bounds path;
    for (Point p : points) {
      path.left = std::min(path.left,int(floorf(p.x))-1); path.right = std::max(path.right,int(ceilf(p.x))+2);
      path.top = std::min(path.top,int(floorf(p.y))-1); path.bottom = std::max(path.bottom,int(ceilf(p.y))+2);
    }
    bounds.include(path);
    const lgfx::rgb888_t ink(color >> 16,(color >> 8) & 255,color & 255);
    if (stroke > 0) {
      for (i=1;i<count;++i) sprite.drawWideLine(points[i-1].x,points[i-1].y,points[i].x,points[i].y,stroke*.5f,ink);
      return;
    }
    // Even-odd scan conversion also fills the concave notches between individual feathers.
    for (int y=path.top; y<path.bottom; ++y) {
      const float scan = float(y)+.5f;
      float crossings[count];
      size_t hits = 0;
      Point a = points[count-1];
      for (Point b : points) {
        if ((a.y > scan) != (b.y > scan))
          crossings[hits++] = a.x+(scan-a.y)*(b.x-a.x)/(b.y-a.y);
        a = b;
      }
      std::sort(crossings,crossings+hits);
      for (i=1;i<hits;i+=2) {
        const int left = int(ceilf(crossings[i-1]-.5f)), right = int(ceilf(crossings[i]-.5f));
        if (right>left) sprite.drawFastHLine(left,y,right-left,ink);
      }
    }
  }
};
