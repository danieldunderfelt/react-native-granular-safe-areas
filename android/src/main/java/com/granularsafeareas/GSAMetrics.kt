package com.granularsafeareas

import android.app.Activity
import android.graphics.PointF
import android.graphics.Rect
import android.graphics.RectF
import android.os.Build
import android.view.RoundedCorner
import android.view.View
import android.view.WindowInsets
import androidx.core.graphics.Insets
import androidx.core.view.DisplayCutoutCompat
import androidx.core.view.WindowInsetsCompat
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.RootViewUtil
import java.lang.ref.WeakReference
import java.util.UUID
import java.util.WeakHashMap
import kotlin.math.max
import kotlin.math.min
import org.json.JSONArray
import org.json.JSONObject

/**
 * The metrics `GranularSafeAreaMetrics` describes, for a view: its size and insets, and what the system draws where,
 * in the view's coordinates, in dp. The JS side builds the regions from them; see `src/android.ts`.
 */
internal object GSAMetrics {
  // UI thread only. Keep the token independent of window titles, activity names and device identifiers.
  private val windowIds = WeakHashMap<View, String>()
  private fun windowId(root: View) = windowIds.getOrPut(root) { UUID.randomUUID().toString() }

  private val BARS = WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.navigationBars()
  private val CAPTION = WindowInsetsCompat.Type.captionBar()
  private val CUTOUT = WindowInsetsCompat.Type.displayCutout()

  /** What a regular safe area avoids: the same types as react-native-safe-area-context. */
  private val SAFE_AREA = BARS or CAPTION or CUTOUT

  /** `APPEARANCE_TRANSPARENT_CAPTION_BAR_BACKGROUND`, API 35. */
  private const val TRANSPARENT_CAPTION = 1 shl 7

  /**
   * Everything the metrics depend on, to tell cheaply whether they may have changed. [update] runs before every frame,
   * so it allocates nothing while nothing changed.
   */
  class Inputs {
    /** The window's insets as reported: the same object until they change. */
    private var raw: WindowInsets? = null
    private var insets: InsetsKey? = null
    private val frame = RectF()
    private var windowWidth = 0
    private var windowHeight = 0
    private var folds = 0
    private var appearance = 0
    private var rtl = false
    private var smallestWidth = 0
    private var density = 0f
    private var read = false

    /** Reads them again for `view`, which the metrics are reported for at `frame` in its window. Returns whether any changed. */
    fun update(view: View, frame: RectF): Boolean {
      val root = view.rootView
      var changed = !read
      read = true
      val raw = root.rootWindowInsets
      if (raw !== this.raw) {
        this.raw = raw
        // Only what the metrics use: the IME's and the gestures' insets change on every frame of a keyboard
        // animation, and nothing here depends on them.
        val key = raw?.let { InsetsKey.of(it, root) }
        if (key != insets) {
          insets = key
          changed = true
        }
      }
      if (frame != this.frame) {
        this.frame.set(frame)
        changed = true
      }
      val windowWidth = root.width
      val windowHeight = root.height
      val folds = GSAFolds.version
      val appearance = appearance(view)
      val rtl = view.layoutDirection == View.LAYOUT_DIRECTION_RTL
      val smallestWidth = view.resources.configuration.smallestScreenWidthDp
      val density = view.resources.displayMetrics.density
      if (windowWidth != this.windowWidth ||
          windowHeight != this.windowHeight ||
          folds != this.folds ||
          appearance != this.appearance ||
          rtl != this.rtl ||
          smallestWidth != this.smallestWidth ||
          density != this.density) {
        this.windowWidth = windowWidth
        this.windowHeight = windowHeight
        this.folds = folds
        this.appearance = appearance
        this.rtl = rtl
        this.smallestWidth = smallestWidth
        this.density = density
        changed = true
      }
      return changed
    }

    /** Forgets them, so the next [update] reports a change. */
    fun reset() {
      read = false
      raw = null
      insets = null
    }
  }

  /** What the metrics use of the window's insets. */
  private data class InsetsKey(
      val statusBars: Insets,
      val navigationBars: Insets,
      val caption: Insets,
      val cutoutInsets: Insets,
      val cutout: DisplayCutoutCompat?,
      val captionButtons: List<Rect>,
      val corners: List<RoundedCorner>,
  ) {
    companion object {
      fun of(raw: WindowInsets, root: View): InsetsKey {
        val insets = WindowInsetsCompat.toWindowInsetsCompat(raw, root)
        return InsetsKey(
            statusBars = insets.getInsets(WindowInsetsCompat.Type.statusBars()),
            navigationBars = insets.getInsets(WindowInsetsCompat.Type.navigationBars()),
            caption = insets.getInsets(CAPTION),
            cutoutInsets = insets.getInsets(CUTOUT),
            cutout = insets.displayCutout,
            captionButtons = captionButtons(raw),
            corners = roundedCorners(raw),
        )
      }
    }
  }

  /** Where `view` is laid out in its window, in pixels, into `out`. */
  fun frameInWindow(view: View, out: RectF = RectF()): RectF {
    out.set(0f, 0f, view.width.toFloat(), view.height.toFloat())
    GSAViews.mapUp(out, view, null, laidOut = true)
    return out
  }

  /**
   * What the window's metrics are reported for, in the window `root` is the root view of: from [windowOrigin] to the
   * window's far edges. Into `out`.
   */
  fun windowFrame(root: View, out: RectF = RectF()): RectF {
    windowOrigin(root, origin)
    out.set(origin.x, origin.y, root.width.toFloat(), root.height.toFloat())
    return out
  }

  private val origin = PointF()
  private var originRoot: WeakReference<View>? = null
  private var originInsets: WindowInsets? = null
  private var originContent: WeakReference<View>? = null
  private var viewportX = 0f
  private var viewportY = 0f
  private val contentOrigin = RectF()

  /**
   * Where the coordinates of the window's metrics start, in the window `root` is the root view of, in pixels, into
   * `out`: where those JS measures views in start, so what JS measures and the metrics agree. `getBoundingClientRect`
   * adds React Native's viewport offset, which leaves the status bar and the cutout out while React Native's
   * edge-to-edge flag is off (before 0.86, everything outside the window's visible display frame), and so starts
   * where the app's content does when the window keeps the content clear of them.
   *
   * Never past where the app's content starts, though: all of it has to be in the metrics. An app that draws under
   * the status bar with the flag off (a translucent status bar), or any edge-to-edge app before React Native 0.86, has
   * content where JS's coordinates are negative, and its metrics stay in the window's coordinates there, as before.
   * Views outside any scope measure in the same coordinates. Only used on the UI thread; allocates nothing until the
   * window's insets change.
   */
  fun windowOrigin(root: View, out: PointF) {
    val insets = root.rootWindowInsets
    if (originRoot?.get() !== root || insets !== originInsets) {
      originRoot = WeakReference(root)
      originInsets = insets
      // The root view of a window is at its origin, so its viewport offset is where JS's coordinates start, negated.
      val offset = RootViewUtil.getViewportOffset(root)
      viewportX = -offset.x.toFloat()
      viewportY = -offset.y.toFloat()
      originContent = root.findViewById<View>(android.R.id.content)?.let { WeakReference(it) }
    }
    var contentX = 0f
    var contentY = 0f
    val content = originContent?.get()
    if (content != null && content.rootView === root) {
      contentOrigin.setEmpty()
      if (GSAViews.mapUp(contentOrigin, content, root, laidOut = true)) {
        contentX = contentOrigin.left
        contentY = contentOrigin.top
      }
    }
    out.set(max(0f, min(viewportX, contentX)), max(0f, min(viewportY, contentY)))
  }

  private fun appearance(view: View): Int =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        view.windowInsetsController?.systemBarsAppearance ?: 0
      } else {
        0
      }

  /** The display's rounded corners, which the platform reports from API 31. */
  private fun roundedCorners(raw: WindowInsets): List<RoundedCorner> =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        buildList { for (position in CORNERS) raw.getRoundedCorner(position)?.let(::add) }
      } else {
        emptyList()
      }

  /** The window buttons in a caption bar (desktop windowing), which the platform reports from API 35. */
  private fun captionButtons(raw: WindowInsets): List<Rect> =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
        raw.getBoundingRects(WindowInsets.Type.captionBar())
      } else {
        emptyList()
      }

  /**
   * The metrics for `view`, reported for `frame` in its window (where it's laid out, or for the window, its
   * [windowFrame]), or `null` while it isn't laid out in a window.
   */
  fun forView(view: View, activity: Activity?, frame: RectF = frameInWindow(view)): JSONObject? {
    if (!view.isAttachedToWindow || view.width == 0 || view.height == 0) return null
    val root = view.rootView
    val raw = root.rootWindowInsets ?: return null
    val insets = WindowInsetsCompat.toWindowInsetsCompat(raw, root)
    val windowWidth = root.width.toFloat()
    val windowHeight = root.height.toFloat()
    val width = frame.width()
    val height = frame.height()
    if (width <= 0f || height <= 0f) return null

    // The part of an inset (from the window's edges) that reaches into the view.
    fun overlap(i: Insets) =
        JSONObject()
            .put("top", dp((i.top - frame.top).coerceIn(0f, height)))
            .put("right", dp((frame.right - (windowWidth - i.right)).coerceIn(0f, width)))
            .put("bottom", dp((frame.bottom - (windowHeight - i.bottom)).coerceIn(0f, height)))
            .put("left", dp((i.left - frame.left).coerceIn(0f, width)))

    // A rect in the window, in the view's coordinates.
    fun local(rect: Rect) =
        rectJSON(
            RectF(rect).apply { offset(-frame.left, -frame.top) },
        )

    val statusTop = insets.getInsets(WindowInsetsCompat.Type.statusBars()).top
    val statusBar = if (statusTop > 0) local(Rect(0, 0, root.width, statusTop)) else null

    val window = Rect(0, 0, root.width, root.height)
    val occlusions = JSONArray()
    insets.displayCutout?.boundingRects?.forEach { rect ->
      if (Rect.intersects(rect, window)) occlusions.put(local(rect).put("active", true))
    }

    val divisions = JSONArray()
    if (activity != null) {
      val offset = windowOffset(activity, root)
      for (fold in GSAFolds.current(activity)) {
        val bounds = Rect(fold.bounds).apply { offset(offset[0], offset[1]) }
        divisions.put(local(bounds).put("active", fold.active))
      }
    }

    val systemBars = JSONArray()
    for (rect in captionButtons(raw)) {
      if (!rect.isEmpty) systemBars.put(local(rect))
    }

    val bounds = RectF(0f, 0f, width, height)
    val corners = JSONArray()
    for (corner in roundedCorners(raw)) {
      val r = corner.radius.toFloat()
      if (r <= 0f) continue
      val cx = corner.center.x.toFloat()
      val cy = corner.center.y.toFloat()
      val square =
          when (corner.position) {
            RoundedCorner.POSITION_TOP_LEFT -> RectF(cx - r, cy - r, cx, cy)
            RoundedCorner.POSITION_TOP_RIGHT -> RectF(cx, cy - r, cx + r, cy)
            RoundedCorner.POSITION_BOTTOM_RIGHT -> RectF(cx, cy, cx + r, cy + r)
            else -> RectF(cx - r, cy, cx, cy + r)
          }
      square.offset(-frame.left, -frame.top)
      if (square.intersect(bounds)) corners.put(rectJSON(square))
    }

    val android =
        JSONObject()
            .put("bars", overlap(insets.getInsets(BARS)))
            .put("caption", overlap(insets.getInsets(CAPTION)))
            .put("cutout", overlap(insets.getInsets(CUTOUT)))
            // The part of the cutout inset that's a curved display edge (API 30+): in the cutout's inset, but not in
            // its bounding rects, so a band with it in can't be broken down into the cameras.
            .put("waterfall", overlap(insets.displayCutout?.waterfallInsets ?: Insets.NONE))
            .put("captionTransparent", appearance(view) and TRANSPARENT_CAPTION != 0)
            .put("corners", corners)

    val idiom = if (view.resources.configuration.smallestScreenWidthDp >= 600) "pad" else "phone"

    return JSONObject()
        .put("platform", "android")
        .put("windowId", windowId(root))
        .put("width", dp(width))
        .put("height", dp(height))
        .put("insets", overlap(insets.getInsets(SAFE_AREA)))
        .put("verticalBarEdge", JSONObject.NULL)
        .put("layoutDirection", if (view.layoutDirection == View.LAYOUT_DIRECTION_RTL) "rtl" else "ltr")
        .put("statusBar", statusBar ?: JSONObject.NULL)
        .put("barRegionInsets", JSONObject.NULL)
        .put("occlusions", occlusions)
        .put("divisions", divisions)
        .put("systemBars", systemBars)
        // Android has no system tab bar. Reported as `null` anyway, as on iOS, so JS never has to guess.
        .put("tabBarFrame", JSONObject.NULL)
        .put("barContainersVisible", false)
        .put("barItemsKnown", false)
        .put("reservedRegionsSupported", false)
        .put("idiom", idiom)
        .put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
        .put("systemVersion", Build.VERSION.SDK_INT.toString())
        .put("android", android)
  }

  private val CORNERS =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        intArrayOf(
            RoundedCorner.POSITION_TOP_LEFT,
            RoundedCorner.POSITION_TOP_RIGHT,
            RoundedCorner.POSITION_BOTTOM_RIGHT,
            RoundedCorner.POSITION_BOTTOM_LEFT,
        )
      } else {
        IntArray(0)
      }

  /** How far `root`'s window is from the activity's on screen: folds are in the activity window's coordinates. */
  private fun windowOffset(activity: Activity, root: View): IntArray {
    val decor = activity.window?.decorView ?: return intArrayOf(0, 0)
    if (decor === root) return intArrayOf(0, 0)
    val a = IntArray(2)
    val b = IntArray(2)
    decor.getLocationOnScreen(a)
    root.getLocationOnScreen(b)
    return intArrayOf(a[0] - b[0], a[1] - b[1])
  }

  fun dp(px: Float): Double = Math.round(PixelUtil.toDIPFromPixel(px) * 1000.0) / 1000.0

  private fun rectJSON(rect: RectF) =
      JSONObject()
          .put("x", dp(rect.left))
          .put("y", dp(rect.top))
          .put("width", dp(rect.width()))
          .put("height", dp(rect.height()))

  // Diagnostics

  private val TYPES =
      linkedMapOf(
          "statusBars" to WindowInsetsCompat.Type.statusBars(),
          "navigationBars" to WindowInsetsCompat.Type.navigationBars(),
          "captionBar" to WindowInsetsCompat.Type.captionBar(),
          "displayCutout" to WindowInsetsCompat.Type.displayCutout(),
          "systemGestures" to WindowInsetsCompat.Type.systemGestures(),
          "mandatorySystemGestures" to WindowInsetsCompat.Type.mandatorySystemGestures(),
          "tappableElement" to WindowInsetsCompat.Type.tappableElement(),
          "ime" to WindowInsetsCompat.Type.ime(),
      )

  private fun insetsJSON(i: Insets) =
      JSONObject().put("top", i.top).put("right", i.right).put("bottom", i.bottom).put("left", i.left)

  private fun pxRect(rect: Rect) =
      JSONObject().put("left", rect.left).put("top", rect.top).put("right", rect.right).put("bottom", rect.bottom)

  /** Everything the platform reports about the activity's window, raw, in pixels, for bug reports and new devices. */
  fun diagnostics(activity: Activity?): JSONObject {
    val out =
        JSONObject()
            .put("platform", "android")
            .put("sdk", Build.VERSION.SDK_INT)
            .put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
            .put("density", PixelUtil.toPixelFromDIP(1f).toDouble())
    val decor = activity?.window?.decorView ?: return out.put("window", JSONObject.NULL)
    val raw = decor.rootWindowInsets ?: return out.put("window", JSONObject.NULL)
    val insets = WindowInsetsCompat.toWindowInsetsCompat(raw, decor)
    val types = JSONObject()
    for ((name, type) in TYPES) {
      // The IME has no maximum insets to ask for.
      val ignoringVisibility =
          try {
            insetsJSON(insets.getInsetsIgnoringVisibility(type))
          } catch (_: IllegalArgumentException) {
            JSONObject.NULL
          }
      types.put(
          name,
          JSONObject()
              .put("insets", insetsJSON(insets.getInsets(type)))
              .put("ignoringVisibility", ignoringVisibility)
              .put("visible", insets.isVisible(type)),
      )
    }
    val cutout =
        insets.displayCutout?.let { c ->
          JSONObject()
              .put(
                  "safeInsets",
                  JSONObject()
                      .put("top", c.safeInsetTop)
                      .put("right", c.safeInsetRight)
                      .put("bottom", c.safeInsetBottom)
                      .put("left", c.safeInsetLeft),
              )
              .put("boundingRects", JSONArray(c.boundingRects.map(::pxRect)))
              .put("waterfallInsets", insetsJSON(c.waterfallInsets))
        }
    val caption = JSONArray()
    captionButtons(raw).forEach { caption.put(pxRect(it)) }
    val corners = JSONObject()
    for (corner in roundedCorners(raw)) {
      corners.put(
          corner.position.toString(),
          JSONObject().put("radius", corner.radius).put("centerX", corner.center.x).put("centerY", corner.center.y),
      )
    }
    val folds = JSONArray()
    for (fold in GSAFolds.current(activity)) {
      folds.put(
          pxRect(fold.bounds)
              .put("state", fold.state)
              .put("orientation", fold.orientation)
              .put("occlusion", fold.occlusion)
              .put("separating", fold.separating)
              .put("active", fold.active),
      )
    }
    val appearance = appearance(decor)
    val metricsFrame = windowFrame(decor)
    out.put("observedWindowId", windowId(decor))
    return out.put(
        "window",
        JSONObject()
            .put("isObserved", true)
            .put("windowId", windowId(decor))
            .put("width", decor.width)
            .put("height", decor.height)
            .put("types", types)
            .put("cutout", cutout ?: JSONObject.NULL)
            .put("captionBarBoundingRects", caption)
            .put("roundedCorners", corners)
            .put("folds", folds)
            .put("systemBarsAppearance", appearance)
            .put("captionTransparent", appearance and TRANSPARENT_CAPTION != 0)
            // What the window's metrics are reported for: where JS's coordinates start, to the window's far edges.
            .put("metricsFrame", pxRect(Rect().apply { metricsFrame.roundOut(this) }))
            .put("metrics", forView(decor, activity, metricsFrame) ?: JSONObject.NULL),
    )
  }
}
