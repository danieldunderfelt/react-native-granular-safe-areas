// The solver runs on the host JVM with this subset of the Android RectF value type.
package android.graphics

import kotlin.math.max
import kotlin.math.min

class RectF(var left: Float = 0f, var top: Float = 0f, var right: Float = 0f, var bottom: Float = 0f) {
  fun width() = right - left
  fun height() = bottom - top
  fun set(x: Float, y: Float, r: Float, b: Float) {
    left = x
    top = y
    right = r
    bottom = b
  }
  fun set(other: RectF) = set(other.left, other.top, other.right, other.bottom)
  fun setEmpty() = set(0f, 0f, 0f, 0f)
  fun intersect(other: RectF): Boolean {
    if (!intersects(this, other)) return false
    set(max(left, other.left), max(top, other.top), min(right, other.right), min(bottom, other.bottom))
    return true
  }
  companion object {
    fun intersects(a: RectF, b: RectF) =
        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
  }
}
