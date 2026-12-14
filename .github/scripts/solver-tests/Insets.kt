package com.granularsafeareas

import android.graphics.RectF
import java.util.StringTokenizer

private class Region(
    override val frame: RectF,
    override val edge: Int,
    override val side: Int,
    val owner: Int,
    override val band: Boolean,
    override val covers: Boolean,
) : GSAObstacle

fun main() {
  checkNative()
  val density = 2.625f
  val solver = GSAInsets(density)
  System.`in`.bufferedReader().forEachLine { row ->
    val tokens = StringTokenizer(row)
    fun int() = tokens.nextToken().toInt()
    fun flag() = int() == 1
    fun pixels() = (tokens.nextToken().toDouble() * density).toFloat()
    fun rect(): RectF {
      val x = pixels()
      val y = pixels()
      return RectF(x, y, x + pixels(), y + pixels())
    }
    fun regions() = Array(int()) { Region(rect(), int(), int(), int(), flag(), flag()) }

    val edges = int()
    val axes = int()
    val dynamic = flag()
    val granular = flag()
    val offset = flag()
    val spacing = pixels()
    val element = rect()
    val original = RectF().apply { set(element) }
    val visible = rect()
    val padding = RectF()
    padding.top = pixels()
    padding.right = pixels()
    padding.bottom = pixels()
    padding.left = pixels()
    val regions = regions()
    val bands = regions()
    val coverage = regions()
    check(!tokens.hasMoreTokens())

    val useRegions = solver.useRegions(dynamic, granular, axes)
    val ignored = solver.applyScrollPolicy(element, visible, axes and 1 != 0, axes and 2 != 0, edges, dynamic)
    val out = solver.insetsFor(element, visible, if (useRegions) regions else bands,
        if (useRegions) null else coverage, edges, ignored, padding, spacing, offset)
    val result = mutableListOf(out.top, out.right, out.bottom, out.left)
    if (offset) {
      val dx = out.gsaOffsetX()
      val dy = out.gsaOffsetY()
      val seen = RectF(original.left + dx, original.top + dy, original.right + dx, original.bottom + dy)
      if (seen.intersect(visible) && seen.width() > 0 && seen.height() > 0) {
        result.addAll(listOf(seen.left, seen.top, seen.width(), seen.height()))
      }
    }
    println(result.joinToString(" ") { (it / density).toString() })
  }
}
