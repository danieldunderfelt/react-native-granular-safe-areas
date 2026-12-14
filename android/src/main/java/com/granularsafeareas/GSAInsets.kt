package com.granularsafeareas

import android.graphics.RectF
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

internal fun RectF.gsaOffsetX() = left - right
internal fun RectF.gsaOffsetY() = top - bottom

/** A selected obstacle, or an unexpanded frame used to establish whole-band coverage. */
internal interface GSAObstacle {
  val frame: RectF
  val edge: Int
  val side: Int
  val band: Boolean
  val covers: Boolean
}

/** All lengths are in pixels. Each host reuses its own scratch space and reads the result before the next call. */
internal class GSAInsets(density: Float) {
  private val clearTolerance = 0.01f * density
  private val bandTolerance = 0.5f * density
  private val insets = RectF()
  private val clipped = RectF()
  private val need = FloatArray(4)
  private val innerNeed = FloatArray(4)
  private var active = IntArray(0)
  private var xs = FloatArray(0)
  private var ys = FloatArray(0)

  private companion object {
    const val TOP = 1
    const val RIGHT = 2
    const val BOTTOM = 4
    const val LEFT = 8
    const val AVOID_SCROLLING_EDGES = 16
  }

  fun useRegions(dynamic: Boolean, granular: Boolean, axes: Int) = dynamic || (granular && axes == 0)

  /** Sweep static scroll axes in place and return the edges handled by the scroll view. */
  fun applyScrollPolicy(
      rect: RectF,
      visible: RectF,
      vertical: Boolean,
      horizontal: Boolean,
      edges: Int,
      dynamic: Boolean,
  ): Int {
    // A position along a scroll axis isn't fixed, so a view that doesn't follow it has to avoid whole bands, measured
    // as if it covered all of the scroll view it can be seen in. Regions on the edges it scrolls towards are the
    // scroll view's content inset's, unless `avoidScrollingEdges` is set or a dynamic view only asks for edges on that
    // axis.
    val edgeBits = edges and (TOP or RIGHT or BOTTOM or LEFT)
    val avoidScrolling = edges and AVOID_SCROLLING_EDGES != 0
    var ignored = 0
    if (vertical) {
      val axisBits = TOP or BOTTOM
      if (!avoidScrolling && !(dynamic && edgeBits != 0 && edgeBits and axisBits.inv() == 0)) {
        ignored = ignored or axisBits
      }
      if (!dynamic) {
        rect.top = visible.top
        rect.bottom = visible.bottom
      }
    }
    if (horizontal) {
      val axisBits = LEFT or RIGHT
      if (!avoidScrolling && !(dynamic && edgeBits != 0 && edgeBits and axisBits.inv() == 0)) {
        ignored = ignored or axisBits
      }
      if (!dynamic) {
        rect.left = visible.left
        rect.right = visible.right
      }
    }
    return ignored
  }

  /** Match the unexpanded, unfiltered evidence against the original band before applying spacing. */
  private fun bandCovers(
      band: GSAObstacle,
      coverage: Array<out GSAObstacle>,
      visible: RectF,
      spacing: Float,
  ): Boolean {
    val frame = band.frame
    val tolerance = bandTolerance - spacing
    for (region in coverage) {
      val f = region.frame
      if (region.covers && RectF.intersects(f, visible) &&
          f.left >= frame.left - tolerance && f.top >= frame.top - tolerance &&
          f.right <= frame.right + tolerance && f.bottom <= frame.bottom + tolerance) return true
    }
    return false
  }

  private fun exits(region: GSAObstacle, edges: Int, ignored: Int): Int {
    val allowed = edges and ignored.inv()
    if (region.edge == 0) {
      return allowed and when (region.side) {
        1 -> TOP or BOTTOM
        2 -> LEFT or RIGHT
        else -> TOP or RIGHT or BOTTOM or LEFT
      }
    }
    val primary = 1 shl (region.edge - 1)
    if (primary and ignored != 0) return 0
    val side = if (region.side > 0) 1 shl (region.side - 1) else 0
    return allowed and (primary or side)
  }

  /** First resolve edge and corner obstacles, then folds against the remaining inner box. */
  fun insetsFor(
      element: RectF,
      visible: RectF,
      list: Array<out GSAObstacle>,
      coverage: Array<out GSAObstacle>?,
      edges: Int,
      ignored: Int,
      paddings: RectF,
      spacing: Float,
      offsetMode: Boolean,
  ): RectF {
    val out = insets
    out.setEmpty()
    // RectF.intersects accepts a line crossing a box, including one made by a fully clipped ancestor.
    // Lines count only as obstacles (hinges), never as the visible area or the moving element.
    if (visible.width() <= 0 || visible.height() <= 0 || element.width() <= 0 || element.height() <= 0) return out
    // Only the part that can be seen counts: an element out of view has no insets, and every inset stays bounded.
    val el = clipped
    el.set(element)
    if (!el.intersect(visible)) return out
    val need = need
    var hasFloating = false
    var activeCount = 0
    var contacts = 0
    var allowed = 0
    if (active.size < list.size) active = IntArray(list.size)
    for (index in list.indices) {
      val region = list[index]
      if (!region.covers || !RectF.intersects(region.frame, visible)) continue
      if (coverage != null && region.band && !bandCovers(region, coverage, visible, spacing)) continue
      val mask = exits(region, edges, ignored)
      if (mask == 0) continue
      active[activeCount++] = index
      allowed = allowed or mask
      if (offsetMode && RectF.intersects(el, region.frame)) contacts++
      if (region.edge == 0) {
        hasFloating = true
        continue
      }
      val f = region.frame
      if (!(el.left < f.right && f.left < el.right && el.top < f.bottom && f.top < el.bottom)) continue
      // Top, right, bottom, left.
      need[0] = f.bottom - el.top
      need[1] = el.right - f.left
      need[2] = el.bottom - f.top
      need[3] = f.right - el.left
      val e = region.edge - 1
      val edgeAllowed = edges and (1 shl e) != 0
      val best =
          if (region.side != 0) {
            // A corner region: away from its edge when the element's own padding or position already clears the
            // unexpanded region there, or when moving away from its edge takes at most half of the view; otherwise
            // away from its side.
            val side = region.side - 1
            val cleared =
                when (e) {
                  0 -> max(el.top, element.top + max(0f, paddings.top)) >= f.bottom - spacing - clearTolerance
                  1 -> min(el.right, element.right - max(0f, paddings.right)) <= f.left + spacing + clearTolerance
                  2 -> min(el.bottom, element.bottom - max(0f, paddings.bottom)) <= f.top + spacing + clearTolerance
                  else -> max(el.left, element.left + max(0f, paddings.left)) >= f.right - spacing - clearTolerance
                }
            val size = if (e == 0 || e == 2) el.height() else el.width()
            // A scrolling edge isn't a way out: the scroll view's content inset handles it.
            val sideAllowed = edges and (1 shl side) != 0 && ignored and (1 shl side) == 0
            when {
              cleared -> if (edgeAllowed) e else -1
              edgeAllowed && need[e] <= size / 2 -> e
              sideAllowed -> side
              edgeAllowed -> e
              else -> -1
            }
          } else if (edgeAllowed) {
            e
          } else {
            -1
          }
      when (best) {
        0 -> out.top = max(out.top, need[0])
        1 -> out.right = max(out.right, need[1])
        2 -> out.bottom = max(out.bottom, need[2])
        3 -> out.left = max(out.left, need[3])
      }
    }
    val innerNeed = innerNeed
    if (hasFloating) for (index in 0 until activeCount) {
      val region = list[active[index]]
      if (region.edge != 0) continue
      val ix = el.left + out.left
      val iy = el.top + out.top
      val imaxX = el.right - out.right
      val imaxY = el.bottom - out.bottom
      if (imaxX <= ix || imaxY <= iy) break
      val f = region.frame
      if (!(ix < f.right && f.left < imaxX && iy < f.bottom && f.top < imaxY)) continue
      need[0] = f.bottom - el.top
      need[1] = el.right - f.left
      need[2] = el.bottom - f.top
      need[3] = f.right - el.left
      innerNeed[0] = f.bottom - iy
      innerNeed[1] = imaxX - f.left
      innerNeed[2] = imaxY - f.top
      innerNeed[3] = f.right - ix
      val candidateBits = exits(region, edges, ignored)
      var best = -1
      for (position in 0 until 4) {
        // A centered vertical fold prefers the physical left inset, including in RTL.
        val i = if (region.side == 2) 3 - position else position
        if (candidateBits and (1 shl i) == 0) continue
        if (best < 0 || innerNeed[i] < innerNeed[best] - clearTolerance) best = i
      }
      when (best) {
        0 -> out.top = max(out.top, need[0])
        1 -> out.right = max(out.right, need[1])
        2 -> out.bottom = max(out.bottom, need[2])
        3 -> out.left = max(out.left, need[3])
      }
    }
    if (!offsetMode || (out.left == 0f && out.top == 0f && out.right == 0f && out.bottom == 0f)) return out
    return offset(element, visible, list, activeCount, allowed, contacts)
  }

  /** A static scroll axis already has the extent of the swept viewport. See computeElementOffset in JS. */
  private fun offset(
      el: RectF,
      visible: RectF,
      list: Array<out GSAObstacle>,
      activeCount: Int,
      allowed: Int,
      contacts: Int,
  ): RectF {
    val out = insets
    fun keepsExtent(dx: Float, dy: Float): Boolean =
        el.left + dx >= min(el.left, visible.left) - clearTolerance &&
            el.right + dx <= max(el.right, visible.right) + clearTolerance &&
            el.top + dy >= min(el.top, visible.top) - clearTolerance &&
            el.bottom + dy <= max(el.bottom, visible.bottom) + clearTolerance

    fun clears(dx: Float, dy: Float): Boolean {
      for (i in 0 until activeCount) {
        val frame = list[active[i]].frame
        if (el.left + dx < frame.right - clearTolerance && el.right + dx > frame.left + clearTolerance &&
            el.top + dy < frame.bottom - clearTolerance && el.bottom + dy > frame.top + clearTolerance) return false
      }
      return true
    }

    fun displacement(dx: Float, dy: Float): RectF {
      out.set(max(0f, dx), max(0f, dy), max(0f, -dx), max(0f, -dy))
      return out
    }

    // Test contact on the visible part, then measure from the real moving edges.
    if (contacts == 1 || allowed.countOneBits() == 1) {
      val dx = when {
        out.left > 0 -> out.left + max(0f, visible.left - el.left)
        out.right > 0 -> -out.right - max(0f, el.right - visible.right)
        else -> 0f
      }
      val dy = when {
        out.top > 0 -> out.top + max(0f, visible.top - el.top)
        out.bottom > 0 -> -out.bottom - max(0f, el.bottom - visible.bottom)
        else -> 0f
      }
      if (keepsExtent(dx, dy) && clears(dx, dy)) return displacement(dx, dy)
    }

    // On collision, each axis of a shortest clear translation is zero or flush with an obstacle.
    val capacity = 1 + 2 * activeCount
    if (xs.size < capacity) {
      xs = FloatArray(capacity)
      ys = FloatArray(capacity)
    }
    var nx = 1
    var ny = 1
    for (i in 0 until activeCount) {
      val frame = list[active[i]].frame
      if (allowed and LEFT != 0 && frame.right > el.left) xs[nx++] = frame.right - el.left
      if (allowed and RIGHT != 0 && frame.left < el.right) xs[nx++] = frame.left - el.right
      if (allowed and TOP != 0 && frame.bottom > el.top) ys[ny++] = frame.bottom - el.top
      if (allowed and BOTTOM != 0 && frame.top < el.bottom) ys[ny++] = frame.top - el.bottom
    }

    var bestX = 0f
    var bestY = 0f
    var bestDistance = Float.POSITIVE_INFINITY
    var bestKeeps = false
    for (i in 0 until nx) {
      val dx = xs[i]
      if (el.left + dx >= visible.right || el.right + dx <= visible.left) continue
      for (j in 0 until ny) {
        val dy = ys[j]
        if ((dx == 0f && dy == 0f) || el.top + dy >= visible.bottom || el.bottom + dy <= visible.top) continue
        val keeps = keepsExtent(dx, dy)
        if (!keeps && bestKeeps) continue
        val distance = floor(hypot(dx, dy) / clearTolerance + 0.5f)
        if (keeps == bestKeeps && (distance > bestDistance ||
            (distance == bestDistance && (dy < bestY || (dy == bestY && dx <= bestX))))) continue
        if (!clears(dx, dy)) continue
        bestX = dx
        bestY = dy
        bestDistance = distance
        bestKeeps = keeps
      }
    }
    return if (bestDistance.isFinite()) displacement(bestX, bestY) else out
  }
}
