package com.granularsafeareas

import android.app.Activity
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
import org.json.JSONArray
import org.json.JSONObject

/**
 * The metrics `GranularSafeAreaMetrics` describes, for a view: its size and insets, and what the system draws where,
 * in the view's coordinates, in dp. The JS side builds the regions from them; see `src/android.ts`.
 */
internal object GSAMetrics {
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
    private val next = RectF()
    private var windowWidth = 0
    private var windowHeight = 0
    private var folds = 0
    private var appearance = 0
    private var rtl = false
    private var smallestWidth = 0
    private var density = 0f
    private var read = false

    /** Reads them again for `view`. Returns whether any of them changed. */
    fun update(view: View): Boolean {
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
      frameInWindow(view, next)
      if (next != frame) {
        frame.set(next)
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
      val corners: List<RoundedCorner?>,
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
            captionButtons =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
                  raw.getBoundingRects(WindowInsets.Type.captionBar())
                } else {
                  emptyList()
                },
            corners =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                  CORNERS.map { raw.getRoundedCorner(it) }
                } else {
                  emptyList()
                },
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

  private fun appearance(view: View): Int =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        view.windowInsetsController?.systemBarsAppearance ?: 0
      } else {
        0
      }

  /** The metrics for `view`, or `null` while it isn't laid out in a window. */
  fun forView(view: View, activity: Activity?): JSONObject? {
    if (!view.isAttachedToWindow || view.width == 0 || view.height == 0) return null
    val root = view.rootView
    val raw = root.rootWindowInsets ?: return null
    val insets = WindowInsetsCompat.toWindowInsetsCompat(raw, root)
    val frame = frameInWindow(view)
    val windowWidth = root.width.toFloat()
    val windowHeight = root.height.toFloat()
    val width = view.width.toFloat()
    val height = view.height.toFloat()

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

    // The window buttons in a caption bar (desktop windowing), which the platform reports from API 35.
    val systemBars = JSONArray()
    if (Build.VERSION.SDK_INT >= 35) {
      for (rect in raw.getBoundingRects(WindowInsets.Type.captionBar())) {
        if (!rect.isEmpty) systemBars.put(local(rect))
      }
    }

    val bounds = RectF(0f, 0f, width, height)
    val corners = JSONArray()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      for (position in CORNERS) {
        val corner = raw.getRoundedCorner(position) ?: continue
        val r = corner.radius.toFloat()
        if (r <= 0f) continue
        val cx = corner.center.x.toFloat()
        val cy = corner.center.y.toFloat()
        val square =
            when (position) {
              RoundedCorner.POSITION_TOP_LEFT -> RectF(cx - r, cy - r, cx, cy)
              RoundedCorner.POSITION_TOP_RIGHT -> RectF(cx, cy - r, cx + r, cy)
              RoundedCorner.POSITION_BOTTOM_RIGHT -> RectF(cx, cy, cx + r, cy + r)
              else -> RectF(cx - r, cy, cx, cy + r)
            }
        square.offset(-frame.left, -frame.top)
        if (square.intersect(bounds)) corners.put(rectJSON(square))
      }
    }

    val android =
        JSONObject()
            .put("bars", overlap(insets.getInsets(BARS)))
            .put("caption", overlap(insets.getInsets(CAPTION)))
            .put("cutout", overlap(insets.getInsets(CUTOUT)))
            .put("captionTransparent", appearance(view) and TRANSPARENT_CAPTION != 0)
            .put("corners", corners)

    val idiom = if (view.resources.configuration.smallestScreenWidthDp >= 600) "pad" else "phone"

    return JSONObject()
        .put("platform", "android")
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
        }
    val caption = JSONArray()
    if (Build.VERSION.SDK_INT >= 35) {
      raw.getBoundingRects(WindowInsets.Type.captionBar()).forEach { caption.put(pxRect(it)) }
    }
    val corners = JSONObject()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      for (position in CORNERS) {
        val corner = raw.getRoundedCorner(position) ?: continue
        corners.put(
            position.toString(),
            JSONObject().put("radius", corner.radius).put("centerX", corner.center.x).put("centerY", corner.center.y),
        )
      }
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
    val appearance =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          decor.windowInsetsController?.systemBarsAppearance ?: 0
        } else {
          0
        }
    return out.put(
        "window",
        JSONObject()
            .put("width", decor.width)
            .put("height", decor.height)
            .put("types", types)
            .put("cutout", cutout ?: JSONObject.NULL)
            .put("captionBarBoundingRects", caption)
            .put("roundedCorners", corners)
            .put("folds", folds)
            .put("systemBarsAppearance", appearance)
            .put("captionTransparent", appearance and TRANSPARENT_CAPTION != 0)
            .put("metrics", forView(decor, activity) ?: JSONObject.NULL),
    )
  }
}
