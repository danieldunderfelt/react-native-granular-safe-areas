package com.granularsafeareas

import android.graphics.PointF
import android.graphics.RectF
import android.view.View
import android.view.ViewParent
import android.view.ViewTreeObserver
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.views.view.ReactViewGroup
import java.lang.ref.WeakReference
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max

/**
 * `SafeAreaView`'s native view: measures itself in the space its regions are in (its scope's provider, or the
 * activity's window outside any scope) and works out the insets it needs there. It applies `offset` itself (a
 * translation on top of its own transform) and reports the rest for JS to apply.
 *
 * A static view is measured as laid out, so where an animation (a screen transition) has it for the moment doesn't
 * count: it measures after every React Native mounting transaction, Android layout pass and change of its props, when
 * it may have been laid out somewhere else. A dynamic view is measured where it's drawn right now, before every frame,
 * so it follows itself as it moves, scrolling and animations included, in the same frame. Either way it works its
 * insets out again only when where it is, or what's around it, changed, and measuring allocates nothing.
 * `GSASafeAreaView.mm` does the same on iOS, and `safeAreaViewInsets` in geometry.ts from JS; keep the three in step.
 *
 * Everything is in pixels here; regions and reported insets are in dp.
 */
class GSASafeAreaView(context: ThemedReactContext) : ReactViewGroup(context) {
  /** A region to avoid, in the provider's coordinates. JS has already applied `avoid` and `spacing`. */
  private class Region(
      override val frame: RectF,
      /** 0 for a floating region, then 1 top, 2 right, 3 bottom, 4 left. */
      override val edge: Int,
      /**
       * For a region in a corner (iPad window controls): the other edge it hugs, coded like [edge], or 0. A view moves
       * away from it instead of [edge] when moving away from [edge] would take more than half of the view.
       */
      override val side: Int,
      /** The view that draws it (an accessory), or 0 for system UI. */
      val owner: Int,
      /** A whole inset band. */
      override val band: Boolean,
  ) : GSAObstacle {
    /** Whether it's drawn on top of this view, so it can cover it. System UI always is. */
    override var covers = owner == 0
    /** What [covers] was worked out from: the owner's view, its parent and its effective visibility. */
    var checkedView: WeakReference<View>? = null
    var checkedParent: WeakReference<ViewParent>? = null
    var checkedVisible = false
  }

  private var regions = NO_REGIONS
  private var bands = NO_REGIONS
  private var coverage = NO_REGIONS
  private var edges = TOP or RIGHT or BOTTOM or LEFT
  private var granular = false
  private var dynamic = false
  private var applyOffset = false
  private var offsetMode = false
  private var guardPadding = false
  private val horizontalPadding = GSAPaddingAxis()
  private val verticalPadding = GSAPaddingAxis()
  private val layoutPadding = RectF()
  private var reportInsets = false
  private var underlying = false
  /** `mode="margin"`: the margin JS added, which moved the view's box in. It's measured without it. */
  private val margins = RectF()
  /** `mode="padding"`: the view's own padding from its style, so a corner region skips sideways exit once cleared. */
  private val paddings = RectF()
  /** Extra clearance already applied to `regions` / `bands`, in pixels. */
  private var spacing = 0f
  private val initialInsets = RectF()
  /** `<SafeAreaView accessory>`: the id this view registers under as a region owner, and where it last said it's drawn. */
  private var ownerId = 0
  private var accessoryShown = false
  private var accessoryReported = false
  private val reportedAccessory = RectF()

  /** The scope the regions are in, which JS took them from: the view measures itself in that space. 0: the window. */
  private var scopeId = 0
  private var observer: ViewTreeObserver? = null
  private var wasAttached = false
  /** Set when something the insets depend on may have changed: props, the view coming into a window, a layout pass. */
  private var dirty = true
  /** Set when the view hierarchy may have changed, so which app UI is drawn on top of this view is worked out again. */
  private var coversDirty = true
  /** React Native's mounting transactions counted when the view last measured. */
  private var mounts = -1
  /** Without a Fabric manager, a static view measures before every frame. */
  private var mountCounter: GSAMounts? = null
  private var measureScheduled = false

  /** Offset mode: the translation applied, the translation React Native gave the view, and what was written. */
  private var offsetX = 0f
  private var offsetY = 0f
  private var baseX = 0f
  private var baseY = 0f
  private var writtenX = Float.NaN
  private var writtenY = Float.NaN

  /** The insets last sent to JS, in pixels: left, top, right, bottom. */
  private val reportedInsets = RectF()
  private var reported = false
  /** Whether the view has measured itself yet. Until it has, it uses what JS measured from React Native's layout. */
  private var measured = false
  /** What the insets were last worked out from: the space, where the view was in it, where it could be seen there. */
  private var measuredSpace: WeakReference<View>? = null
  private val measuredRect = RectF()
  private val measuredVisible = RectF()
  private var measuredAxes = 0

  // Scratch, so measuring allocates nothing. Only used on the UI thread.
  private val rect = RectF()
  private val clip = RectF()
  private val drawn = RectF()
  private val visible = RectF()
  private val shift = PointF()
  /** Where the coordinates the regions are in start, in the space's own: the window's start where JS's do. */
  private val origin = PointF()
  private val solver = GSAInsets(PixelUtil.toPixelFromDIP(1f))
  private val epsilon = PixelUtil.toPixelFromDIP(0.25f)
  private val paddingTolerance = PixelUtil.toPixelFromDIP(0.5f)

  private val preDraw =
      ViewTreeObserver.OnPreDrawListener {
        if (dynamic || dirty || mounts != mountCounter?.count) {
          measure()
        } else if (ownerId != 0) {
          val space = space()
          if (space != null) publishAccessory(space) else reportAccessory(null)
        }
        true
      }
  private val globalLayout =
      ViewTreeObserver.OnGlobalLayoutListener {
        dirty = true
        coversDirty = true
      }
  private val scheduledMeasure = Runnable {
    measureScheduled = false
    if (dirty) measure()
  }

  // Props, applied together in [afterUpdate].

  internal fun setRegions(value: ReadableArray?) {
    regions = regionsFrom(value)
    coversDirty = true
    resetPaddingGuard()
  }

  internal fun setBands(value: ReadableArray?) {
    bands = regionsFrom(value)
    coversDirty = true
    resetPaddingGuard()
  }

  internal fun setCoverage(value: ReadableArray?) {
    coverage = regionsFrom(value)
    coversDirty = true
    resetPaddingGuard()
  }

  internal fun setOffsetMode(value: Boolean) {
    offsetMode = value
  }

  internal fun setGuardPadding(value: Boolean) {
    if (guardPadding != value) resetPaddingGuard()
    guardPadding = value
  }

  internal fun recordLayoutPadding(left: Int, top: Int, right: Int, bottom: Int) {
    layoutPadding.set(left.toFloat(), top.toFloat(), right.toFloat(), bottom.toFloat())
    if (guardPadding) dirty = true
  }

  private fun resetPaddingGuard() {
    horizontalPadding.reset()
    verticalPadding.reset()
  }

  internal fun setEdges(value: Int) {
    if (edges != value) resetPaddingGuard()
    edges = value
  }

  internal fun setGranular(value: Boolean) {
    if (granular != value) resetPaddingGuard()
    granular = value
  }

  internal fun setDynamic(value: Boolean) {
    if (dynamic != value) resetPaddingGuard()
    dynamic = value
  }

  internal fun setApplyOffset(value: Boolean) {
    applyOffset = value
  }

  internal fun setReportInsets(value: Boolean) {
    if (value != reportInsets) {
      reportInsets = value
      reported = reported && !measured
    }
  }

  internal fun setUnderlying(value: Boolean) {
    underlying = value
    coversDirty = true
  }

  internal fun setMargins(value: ReadableMap?) {
    read(value, margins)
  }

  internal fun setPaddings(value: ReadableMap?) {
    read(value, paddings)
  }

  internal fun setSpacing(value: Double) {
    // `max` passes NaN through: a spacing that isn't a number counts as none, as in JS and on iOS.
    spacing = PixelUtil.toPixelFromDIP(if (value.isFinite()) max(0.0, value) else 0.0)
  }

  internal fun setInitialInsets(value: ReadableMap?) {
    read(value, initialInsets)
  }

  internal fun setOwnerId(value: Int) {
    if (value == ownerId) return
    GSAOwners.unregister(ownerId, this)
    ownerId = value
    GSAOwners.register(ownerId, this)
    coversDirty = true
    accessoryReported = false
  }

  internal fun setScopeId(value: Int) {
    if (scopeId != value) {
      resetPaddingGuard()
      accessoryReported = false
    }
    scopeId = value
  }

  /** After a batch of props: start from what JS measured until the view has measured itself, then measure. */
  internal fun afterUpdate() {
    var x = offsetX
    var y = offsetY
    if (!measured) {
      // Start from what JS measured from React Native's layout, so the first frame is right.
      x = initialInsets.left - initialInsets.right
      y = initialInsets.top - initialInsets.bottom
      reportedInsets.set(initialInsets)
      reported = true
    }
    if (applyOffset) applyOffset(x, y) else applyOffset(0f, 0f)
    // Measured in the next frame, once every ancestor is in its new place: before it's drawn, or on its own if nothing
    // is drawn (a view that isn't visible).
    dirty = true
    if (!measureScheduled) {
      measureScheduled = true
      postOnAnimation(scheduledMeasure)
    }
  }

  /** React Native set the view's transform: put the translation back on top of it. */
  internal fun transformDidChange() {
    writtenX = Float.NaN
    writtenY = Float.NaN
    applyOffset(offsetX, offsetY)
    // An accessory is reported where it's drawn, with its own transform.
    if (ownerId != 0) dirty = true
  }

  internal fun dropped() {
    GSAOwners.unregister(ownerId, this)
  }

  // Change sources

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (wasAttached) {
      // Coming back (a Modal dismissed, a screen popped back to, a tab selected again) can change what's around the
      // provider, and the views coming back together share one re-read.
      GSAProviderView.forScope(this, scopeId)?.scheduleRefresh()
      GSAWindowObserver.of(this)?.scheduleRefresh()
    }
    wasAttached = true
    dirty = true
    coversDirty = true
    (context as? ReactContext)?.let { mountCounter = GSAMounts.watch(it) }
    observer =
        viewTreeObserver.also {
          it.addOnPreDrawListener(preDraw)
          it.addOnGlobalLayoutListener(globalLayout)
        }
  }

  override fun onDetachedFromWindow() {
    stopObserving()
    removeCallbacks(scheduledMeasure)
    measureScheduled = false
    if (ownerId != 0) reportAccessory(null)
    accessoryReported = false
    super.onDetachedFromWindow()
  }

  private fun stopObserving() {
    mountCounter?.release()
    mountCounter = null
    for (target in listOfNotNull(observer, viewTreeObserver)) {
      if (target.isAlive) {
        target.removeOnPreDrawListener(preDraw)
        target.removeOnGlobalLayoutListener(globalLayout)
      }
    }
    observer = null
  }

  // Measuring

  /**
   * The space the regions are in, which JS took them from (`scopeId`): that scope's provider wherever it is, since
   * views map across windows (a Modal's content is in a window of its own), or for 0 the activity's window, which the
   * default store's metrics are reported in. `null` while the scope's provider isn't mounted or isn't in a window.
   * Sets [origin].
   */
  private fun space(): View? {
    origin.set(0f, 0f)
    if (scopeId != 0) return GSAProviderView.forScope(this, scopeId)?.takeIf { it.isAttachedToWindow }
    val window =
        (GSAWindowObserver.of(this)?.view ?: (context as? ThemedReactContext)?.currentActivity?.window?.decorView)
            ?.takeIf { it.isAttachedToWindow } ?: rootView
    GSAMetrics.windowOrigin(window, origin)
    return window
  }

  /**
   * Which regions can cover this view: system UI always; app UI when its view is drawn on top of this one (a Modal
   * isn't covered by the tab bar of the screen beneath it), or, with `underlying`, whenever it's drawn at all. Returns
   * whether that changed for any of them.
   */
  private fun updateCovers(list: Array<Region>, force: Boolean): Boolean {
    var changed = false
    for (region in list) {
      if (region.owner == 0) continue
      val owner = GSAOwners[this, region.owner]
      val ownerParent = owner?.parent
      val ownerVisible = owner != null && GSAViews.isVisible(owner)
      if (!force &&
          region.checkedView?.get() === owner &&
          region.checkedParent?.get() === ownerParent &&
          region.checkedVisible == ownerVisible) {
        continue
      }
      if (region.checkedView?.get() !== owner) region.checkedView = owner?.let { WeakReference(it) }
      if (region.checkedParent?.get() !== ownerParent) region.checkedParent = ownerParent?.let { WeakReference(it) }
      region.checkedVisible = ownerVisible
      // Avoid cycles when both accessories request underlying UI. The one drawn above always wins.
      val includeBelow = underlying && !(ownerId != 0 && owner is GSASafeAreaView)
      val covers =
          owner != null &&
              ownerVisible &&
              if (includeBelow) owner.rootView === rootView && !GSAViews.areRelated(owner, this)
              else GSAViews.isDrawnAbove(owner, this)
      if (covers != region.covers) {
        region.covers = covers
        changed = true
      }
    }
    return changed
  }

  /**
   * Measures where the view is in the space its regions are in and, when that or what's around it changed, applies
   * the insets it needs there.
   */
  private fun measure() {
    val parent = parent as? View ?: return
    if (!isAttachedToWindow) return
    val count = mountCounter?.count ?: (mounts + 1)
    if (count != mounts) {
      // A transaction can reorder views, or bring an accessory's view in or out.
      mounts = count
      coversDirty = true
    }
    // While the space the regions are in can't be found, the view keeps what it has rather than measure itself
    // somewhere its regions aren't, and looks again before the next frame.
    val space = space()
    if (space == null) {
      if (ownerId != 0) reportAccessory(null)
      dirty = true
      return
    }
    val force = dirty
    dirty = false
    val coversChanged =
        updateCovers(regions, coversDirty) or updateCovers(bands, coversDirty) or updateCovers(coverage, coversDirty)
    coversDirty = false

    // A static view is measured as laid out, so where an animation has it for the moment doesn't count. A dynamic view
    // follows what's on screen. Either way without its own transform, so applying the offset never feeds back into
    // it, and without the margin JS gave it.
    val laidOut = !dynamic
    rect.set(
        left - margins.left - parent.scrollX,
        top - margins.top - parent.scrollY,
        right + margins.right - parent.scrollX,
        bottom + margins.bottom - parent.scrollY,
    )

    // One walk up to the space (the window, for a view outside its scope's provider): where the view can be seen
    // (inside every clipping ancestor: a scroll view, `overflow: hidden`), and the scroll views around it.
    //
    // A static view's position along a scroll axis isn't fixed, and neither is that of a clip that scrolls along with
    // it (a list row, a rounded card). Such a clip is stretched along the axis, so only the scroll view's own bounds
    // count there: otherwise a row would only avoid what's beside wherever it was last laid out. In a pager, the view
    // and the clips that page with it are measured where the page comes to rest. A dynamic view follows what's on
    // screen, so it takes every clip where it is right now.
    var clipped = false
    var axes = 0
    var node: View = parent
    while (node !== space) {
      val scrollAxes = GSAViews.scrollAxes(node)
      if (scrollAxes != 0) {
        if (GSAViews.pagingEnabled(node)) {
          // A pager's content comes to rest on a page, so it's measured where it will rest, like content that doesn't
          // scroll. A dynamic view follows it as it moves instead.
          if (!dynamic) {
            val dx =
                if (scrollAxes and GSAViews.HORIZONTAL != 0) restingShift(rect.centerX(), node.scrollX, node.width)
                else 0f
            val dy =
                if (scrollAxes and GSAViews.VERTICAL != 0) restingShift(rect.centerY(), node.scrollY, node.height)
                else 0f
            rect.offset(dx, dy)
            if (clipped && !clip.isEmpty) clip.offset(dx, dy)
          }
        } else {
          axes = axes or scrollAxes
          if (!dynamic && clipped && !clip.isEmpty) {
            if (scrollAxes and GSAViews.VERTICAL != 0) {
              clip.top = -UNBOUNDED
              clip.bottom = UNBOUNDED
            }
            if (scrollAxes and GSAViews.HORIZONTAL != 0) {
              clip.left = -UNBOUNDED
              clip.right = UNBOUNDED
            }
          }
        }
      }
      if (GSAViews.clips(node)) {
        if (!clipped) {
          clip.set(0f, 0f, node.width.toFloat(), node.height.toFloat())
          clipped = true
        } else if (!clip.intersect(0f, 0f, node.width.toFloat(), node.height.toFloat())) {
          clip.setEmpty()
        }
      }
      val up = node.parent as? View
      GSAViews.toParent(rect, node, up, laidOut)
      if (clipped && !clip.isEmpty) GSAViews.toParent(clip, node, up, laidOut)
      node = up ?: break
    }
    if (node !== space) {
      // The space isn't above the view: from the coordinates of the view's window to the space's, across windows too
      // (a Modal's content is in a window of its own).
      if (!GSAViews.windowToSpace(node, space, laidOut, shift)) {
        if (ownerId != 0) reportAccessory(null)
        return
      }
      rect.offset(shift.x, shift.y)
      if (clipped && !clip.isEmpty) clip.offset(shift.x, shift.y)
    }
    if (origin.x != 0f || origin.y != 0f) {
      rect.offset(-origin.x, -origin.y)
      if (clipped && !clip.isEmpty) clip.offset(-origin.x, -origin.y)
    }
    visible.set(0f, 0f, space.width - origin.x, space.height - origin.y)
    if (clipped && !visible.intersect(clip)) visible.setEmpty()

    val useRegions = solver.useRegions(dynamic, granular, axes)
    val ignored = solver.applyScrollPolicy(
        rect, visible, axes and GSAViews.VERTICAL != 0, axes and GSAViews.HORIZONTAL != 0, edges, dynamic)
    // A static view entirely out of view keeps what it has: it isn't laid out there.
    if (!dynamic && !RectF.intersects(rect, visible)) {
      if (ownerId != 0) publishAccessory(space)
      return
    }
    if (force ||
        coversChanged ||
        !measured ||
        measuredSpace?.get() !== space ||
        rect != measuredRect ||
        visible != measuredVisible ||
        axes != measuredAxes) {
      if (guardPadding && (coversChanged || visible != measuredVisible || measuredSpace?.get() !== space)) {
        resetPaddingGuard()
      }
      measured = true
      if (measuredSpace?.get() !== space) measuredSpace = WeakReference(space)
      measuredRect.set(rect)
      measuredVisible.set(visible)
      measuredAxes = axes
      val next = insetsFor(rect, visible, if (useRegions) regions else bands, !useRegions, ignored)
      if (guardPadding) {
        val padding = layoutPadding
        if (horizontalPadding.update(rect.left, rect.right, padding.left, padding.right, paddingTolerance)) {
          next.left = reportedInsets.left
          next.right = reportedInsets.right
        }
        if (verticalPadding.update(rect.top, rect.bottom, padding.top, padding.bottom, paddingTolerance)) {
          next.top = reportedInsets.top
          next.bottom = reportedInsets.bottom
        }
      }
      applyInsets(next)
    }
    if (ownerId != 0) publishAccessory(space)
  }

  /**
   * How far a pager's content moves along one axis once it comes to rest on the page that holds `center`, which is in
   * the pager's own coordinates: `scroll` is where it is now, `page` the size of a page.
   */
  private fun restingShift(center: Float, scroll: Int, page: Int): Float {
    if (page <= 0) return 0f
    return scroll - floor((center + scroll) / page) * page
  }

  private fun insetsFor(element: RectF, visible: RectF, list: Array<Region>, wholeBands: Boolean, ignored: Int): RectF =
      solver.insetsFor(element, visible, list, if (wholeBands) coverage else null,
          edges, ignored, paddings, spacing, offsetMode)

  private fun applyInsets(insets: RectF) {
    if (applyOffset) applyOffset(insets.gsaOffsetX(), insets.gsaOffsetY())
    else applyOffset(0f, 0f)
    if (reportInsets) reportInsets(insets)
  }

  /**
   * Translates the view by `x`, `y` on top of the translation React Native gave it. Android applies translation after
   * scale and rotation, so it's in the parent's units even when the view scales or rotates.
   */
  private fun applyOffset(x: Float, y: Float) {
    val currentX = translationX
    val currentY = translationY
    val ours = currentX == writtenX && currentY == writtenY
    if (ours && abs(x - offsetX) < epsilon && abs(y - offsetY) < epsilon) return
    if (!ours) {
      // React Native or Reanimated set the translation since: that's the base now.
      baseX = currentX
      baseY = currentY
    }
    offsetX = x
    offsetY = y
    writtenX = baseX + x
    writtenY = baseY + y
    if (currentX != writtenX) translationX = writtenX
    if (currentY != writtenY) translationY = writtenY
  }

  /** Padding and margin change layout, which only React Native can do, so JS applies them. */
  private fun reportInsets(insets: RectF) {
    if (reported &&
        abs(insets.left - reportedInsets.left) < epsilon &&
        abs(insets.top - reportedInsets.top) < epsilon &&
        abs(insets.right - reportedInsets.right) < epsilon &&
        abs(insets.bottom - reportedInsets.bottom) < epsilon) {
      return
    }
    val top = GSAMetrics.dp(insets.top)
    val right = GSAMetrics.dp(insets.right)
    val bottom = GSAMetrics.dp(insets.bottom)
    val left = GSAMetrics.dp(insets.left)
    val sent =
        GSAEvent.dispatch(this, GSAEvent.INSETS_CHANGE) {
          putDouble("top", top)
          putDouble("right", right)
          putDouble("bottom", bottom)
          putDouble("left", left)
        }
    if (sent) {
      reported = true
      reportedInsets.set(insets)
    } else {
      // Not in a surface yet: again before the next frame.
      dirty = true
    }
  }

  /** `<SafeAreaView accessory>`: tells JS where the view is drawn, for the region it takes. */
  private fun publishAccessory(space: View) {
    // Sample after applyInsets. Even a static accessory can be animated, scrolled or clipped above its provider.
    val shown = GSAViews.visibleFrame(this, space, drawn, shift)
    drawn.offset(-origin.x, -origin.y)
    reportAccessory(
        if (shown && drawn.intersect(0f, 0f, space.width - origin.x, space.height - origin.y)) drawn else null,
    )
  }

  private fun reportAccessory(frame: RectF?) {
    if (frame == null && accessoryReported && !accessoryShown) return
    if (frame != null && accessoryReported && accessoryShown &&
        abs(frame.left - reportedAccessory.left) < epsilon &&
        abs(frame.top - reportedAccessory.top) < epsilon &&
        abs(frame.width() - reportedAccessory.width()) < epsilon &&
        abs(frame.height() - reportedAccessory.height()) < epsilon) {
      return
    }
    val shown = frame != null
    val x = GSAMetrics.dp(frame?.left ?: 0f)
    val y = GSAMetrics.dp(frame?.top ?: 0f)
    val width = GSAMetrics.dp(frame?.width() ?: 0f)
    val height = GSAMetrics.dp(frame?.height() ?: 0f)
    val sent =
        GSAEvent.dispatch(this, GSAEvent.ACCESSORY_CHANGE) {
          putBoolean("visible", shown)
          putDouble("x", x)
          putDouble("y", y)
          putDouble("width", width)
          putDouble("height", height)
        }
    if (sent) {
      accessoryReported = true
      accessoryShown = shown
      if (frame != null) reportedAccessory.set(frame)
    } else {
      dirty = true
    }
  }

  private companion object {
    /** The low four bits are physical edges. For scrolling edges, 16 forces avoidance and 32 forces ignoring. */
    const val TOP = 1
    const val RIGHT = 2
    const val BOTTOM = 4
    const val LEFT = 8

    /**
     * Stretches a clip along a scroll axis, where the position of content that scrolls isn't fixed. Far beyond any
     * window, and finite, so every sum with it is still a number.
     */
    const val UNBOUNDED = 1e9f

    val NO_REGIONS = emptyArray<Region>()

    private val FRAME_KEYS = arrayOf("x", "y", "width", "height")

    fun regionsFrom(value: ReadableArray?): Array<Region> {
      value ?: return NO_REGIONS
      return (0 until value.size()).mapNotNull { i ->
        val map = value.getMap(i) ?: return@mapNotNull null
        // A frame that isn't made of numbers can't be avoided: it's left out, as on iOS.
        if (FRAME_KEYS.any { !map.getDouble(it).isFinite() }) return@mapNotNull null
        val x = PixelUtil.toPixelFromDIP(map.getDouble("x"))
        val y = PixelUtil.toPixelFromDIP(map.getDouble("y"))
        Region(
            frame =
                RectF(
                    x,
                    y,
                    x + PixelUtil.toPixelFromDIP(map.getDouble("width")),
                    y + PixelUtil.toPixelFromDIP(map.getDouble("height")),
                ),
            edge = if (map.hasKey("edge")) map.getInt("edge") else 0,
            side = if (map.hasKey("side")) map.getInt("side") else 0,
            owner = if (map.hasKey("owner")) map.getInt("owner") else 0,
            band = map.hasKey("band") && map.getBoolean("band"),
        )
      }.toTypedArray()
    }

    /**
     * Reads `{top, right, bottom, left}` in dp into `out`, in pixels, as left, top, right, bottom. A side that isn't a
     * finite number reads as 0, as on iOS.
     */
    fun read(value: ReadableMap?, out: RectF) {
      fun side(name: String): Float {
        if (value == null || !value.hasKey(name) || value.isNull(name)) return 0f
        val dp = value.getDouble(name)
        return if (dp.isFinite()) PixelUtil.toPixelFromDIP(dp) else 0f
      }
      out.set(side("left"), side("top"), side("right"), side("bottom"))
    }
  }
}
