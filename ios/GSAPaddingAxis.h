#pragma once

#include <cmath>

/// A content-sized box can grow towards an obstacle by precisely the padding applied on that edge. Keep its
/// previous target while the animation drives that growth, including frames at rest. A scroll, an independent
/// layout change or a new set of obstacles starts a fresh measurement. See GSAPaddingAxis.kt.
struct GSAPaddingAxis {
  double start = 0, end = 0, before = 0, after = 0;
  bool hold = false;

  bool update(double nextStart, double nextEnd, double nextBefore, double nextAfter, double tolerance)
  {
    const double growth = (nextEnd - nextStart) - (end - start);
    auto follows = [&](double moved, double padding) {
      return padding != 0 && std::abs(moved - padding) < tolerance && std::abs(growth - padding) < tolerance;
    };
    if (nextStart != start || nextEnd != end || nextBefore != before || nextAfter != after) {
      hold = end > start && (follows(start - nextStart, nextBefore - before) || follows(nextEnd - end, nextAfter - after));
    }
    start = nextStart;
    end = nextEnd;
    before = nextBefore;
    after = nextAfter;
    return hold;
  }
};
