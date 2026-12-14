package com.granularsafeareas

import kotlin.math.abs

/** Hold the last inset target while the box grows towards an obstacle by its own padding. See GSAPaddingAxis.h. */
internal class GSAPaddingAxis {
  private var start = 0f
  private var end = 0f
  private var before = 0f
  private var after = 0f
  private var hold = false

  fun reset() {
    start = 0f
    end = 0f
    hold = false
  }

  fun update(nextStart: Float, nextEnd: Float, nextBefore: Float, nextAfter: Float, tolerance: Float): Boolean {
    val growth = (nextEnd - nextStart) - (end - start)
    fun follows(moved: Float, padding: Float) =
        padding != 0f && abs(moved - padding) < tolerance && abs(growth - padding) < tolerance
    if (nextStart != start || nextEnd != end || nextBefore != before || nextAfter != after) {
      hold = end > start && (follows(start - nextStart, nextBefore - before) || follows(nextEnd - end, nextAfter - after))
    }
    start = nextStart
    end = nextEnd
    before = nextBefore
    after = nextAfter
    return hold
  }
}
