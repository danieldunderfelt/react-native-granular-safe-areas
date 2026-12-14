package com.granularsafeareas

import android.content.Context
import android.content.pm.ApplicationInfo
import android.graphics.Matrix
import android.graphics.PointF
import android.graphics.RectF
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.util.SparseArray
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import androidx.core.widget.NestedScrollView
import com.facebook.react.uimanager.ReactOverflowView
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.views.scroll.ReactHorizontalScrollView
import com.facebook.react.views.scroll.ReactScrollView
import java.lang.ref.WeakReference
import java.lang.reflect.Field
import java.util.WeakHashMap

/**
 * Geometry and draw order of Android views.
 *
 * A view's own coordinates are where its children are drawn: their `left` and `top`, minus the view's scroll. A rect
 * in them maps to the parent's through the view's transform (`matrix`), then its `left` and `top`, then the parent's
 * scroll. "Laid out" leaves the transforms out: where layout put things, wherever animations have them for the moment.
 */
internal object GSAViews {
  /** The main thread's handler, shared: for work posted to run after everything happening now. */
  val mainHandler = Handler(Looper.getMainLooper())

  /**
   * Maps `rect`, in `view`'s own coordinates, to `parent`'s (`view`'s parent, or `null` for the window's when `view` is
   * the root): one step of [mapUp].
   */
  fun toParent(rect: RectF, view: View, parent: View?, laidOut: Boolean) {
    if (!laidOut) {
      val matrix = view.matrix
      if (!matrix.isIdentity) matrix.mapRect(rect)
      // Drawn after the view's own transform, and before its position.
      skewOf(view)?.let { if (!it.isIdentity) it.mapRect(rect) }
    }
    rect.offset(
        view.left.toFloat() - (parent?.scrollX ?: 0),
        view.top.toFloat() - (parent?.scrollY ?: 0),
    )
  }

  /**
   * Maps `rect`, in `view`'s own coordinates, to `ancestor`'s. Returns false when `ancestor` isn't above `view` (or is
   * `null`): `rect` is then in the window's coordinates.
   */
  fun mapUp(rect: RectF, view: View, ancestor: View?, laidOut: Boolean): Boolean {
    var current = view
    while (current !== ancestor) {
      val parent = current.parent as? View
      toParent(rect, current, parent, laidOut)
      current = parent ?: return false
    }
    return true
  }

  private val location = IntArray(2)
  private val spaceOrigin = RectF()
  private val inverse = Matrix()

  /** Undo [toParent] for a descendant of the root. Ancestors above a provider can clip its contents too. */
  private fun fromRoot(rect: RectF, view: View): Boolean {
    val parent = view.parent as? View ?: return true
    if (!fromRoot(rect, parent)) return false
    rect.offset((parent.scrollX - view.left).toFloat(), (parent.scrollY - view.top).toFloat())
    val skew = skewOf(view)
    if (skew != null && !skew.isIdentity) {
      if (!skew.invert(inverse)) return false
      inverse.mapRect(rect)
    }
    val matrix = view.matrix
    if (!matrix.isIdentity) {
      if (!matrix.invert(inverse)) return false
      inverse.mapRect(rect)
    }
    return true
  }

  /** Final drawn frame through each ancestor's opacity, transform and clip. Scratch is owned by the caller. */
  fun visibleFrame(view: View, space: View, out: RectF, shift: PointF): Boolean {
    if (!view.isAttachedToWindow || view.windowVisibility != View.VISIBLE) return false
    out.set(0f, 0f, view.width.toFloat(), view.height.toFloat())
    var opacity = 1f
    var node = view
    while (true) {
      opacity *= node.alpha
      if (node.visibility != View.VISIBLE || opacity < 0.01f || out.isEmpty) return false
      val up = node.parent as? View
      if ((up == null || clips(node)) && !out.intersect(0f, 0f, node.width.toFloat(), node.height.toFloat())) {
        return false
      }
      if (up == null) break
      toParent(out, node, up, laidOut = false)
      node = up
    }
    if (node === space.rootView) return fromRoot(out, space)
    // A React Native modal has a separate root window.
    if (!windowToSpace(node, space, false, shift)) return false
    out.offset(shift.x, shift.y)
    return true
  }

  private val ownerFrame = RectF()
  private val ownerShift = PointF()

  fun isVisible(owner: View): Boolean = visibleFrame(owner, owner.rootView, ownerFrame, ownerShift)

  /**
   * How far a point moves from the coordinates of the window `root` is the root view of to `space`'s own, across
   * windows too: a Modal's content is in a window of its own. Into `out`. False when either isn't in a window.
   */
  fun windowToSpace(root: View, space: View, laidOut: Boolean, out: PointF): Boolean {
    if (!root.isAttachedToWindow || !space.isAttachedToWindow) return false
    root.getLocationOnScreen(location)
    val x = location[0].toFloat()
    val y = location[1].toFloat()
    spaceOrigin.setEmpty()
    mapUp(spaceOrigin, space, null, laidOut)
    space.rootView.getLocationOnScreen(location)
    out.set(x - spaceOrigin.left - location[0], y - spaceOrigin.top - location[1])
    return true
  }

  /**
   * The id of the tag React Native (0.87+) keeps a skewed view's transform in: it applies a transform with a skew as the
   * view's animation matrix, which `View.matrix` leaves out. 0 before 0.87. The consumer ProGuard rules keep it.
   */
  private val skewTag: Int by lazy {
    try {
      Class.forName("com.facebook.react.R\$id").getField("skew_animation_matrix").getInt(null)
    } catch (_: Exception) {
      0
    }
  }

  /**
   * The transform React Native applied to `view` as its animation matrix (a skew), if any. Read from React Native's tag:
   * `View.getAnimationMatrix` allocates a matrix on every call.
   */
  private fun skewOf(view: View): Matrix? =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && skewTag != 0) view.getTag(skewTag) as? Matrix else null

  /** Whether `view` clips what's drawn inside it to its bounds: a scroll view, `overflow: hidden`, a clipping layout. */
  fun clips(view: View): Boolean =
      when (view) {
        is ScrollView, is HorizontalScrollView, is NestedScrollView -> true
        is ReactOverflowView -> view.overflow.let { it != null && it != "visible" }
        is ViewGroup -> view.clipChildren
        else -> false
      }

  const val VERTICAL = 1
  const val HORIZONTAL = 2

  /** The axes `view` scrolls its content along, if it's a scroll view: 0 when it isn't, or can't scroll. */
  fun scrollAxes(view: View): Int =
      when (view) {
        is ReactScrollView -> if (view.scrollEnabled) VERTICAL else 0
        is ReactHorizontalScrollView -> if (view.scrollEnabled) HORIZONTAL else 0
        is ScrollView -> VERTICAL
        // React Native's nested scroll view (0.87+, experimental) has the same flags as its other scroll views.
        is NestedScrollView -> if (flag(view, SCROLL_ENABLED) != false) VERTICAL else 0
        is HorizontalScrollView -> HORIZONTAL
        else -> 0
      }

  /** Whether a React Native scroll view pages. `false` for any other view, and if its flag can't be read. */
  fun pagingEnabled(view: View): Boolean = flag(view, PAGING) == true

  private const val PAGING = 0
  private const val SCROLL_ENABLED = 1

  /**
   * The names React Native's scroll views have given each flag: `mPagingEnabled` in the Java views up to 0.86,
   * `pagingEnabled` in the Kotlin ones since. The consumer ProGuard rules (`proguard-rules.pro`) keep them in minified
   * builds.
   */
  private val FLAG_NAMES = arrayOf(arrayOf("pagingEnabled", "mPagingEnabled"), arrayOf("scrollEnabled"))

  /** By class: the fields of each flag, `null` where it has none. Looked up once per class, found or not. */
  private val flagFields = HashMap<Class<*>, Array<Field?>>()
  private var warnedPaging = false

  /**
   * A private flag of a React Native scroll view, read by reflection: there's no getter for it. `null` for any other
   * view, or when the flag can't be found.
   */
  private fun flag(view: View, flag: Int): Boolean? {
    if (!isReactScrollView(view)) return null
    val field = fieldsOf(view)[flag] ?: return null
    return try {
      field.getBoolean(view)
    } catch (_: Exception) {
      null
    }
  }

  private fun isReactScrollView(view: View): Boolean =
      view is ReactScrollView ||
          view is ReactHorizontalScrollView ||
          (view is NestedScrollView && view.javaClass.name.startsWith("com.facebook.react."))

  private fun fieldsOf(view: View): Array<Field?> {
    flagFields[view.javaClass]?.let {
      return it
    }
    val fields = Array(FLAG_NAMES.size) { flag -> findField(view.javaClass, FLAG_NAMES[flag]) }
    flagFields[view.javaClass] = fields
    if (fields[PAGING] == null && !warnedPaging && isDebuggable(view)) {
      // Without it, a horizontal pager is measured like any other scroll view: its views avoid whole bands.
      warnedPaging = true
      Log.w(
          TAG,
          "Can't tell whether ${view.javaClass.name} pages: none of its fields is named " +
              "${FLAG_NAMES[PAGING].joinToString(" or ")}. SafeAreaViews in a pager will avoid whole inset bands.",
      )
    }
    return fields
  }

  private fun findField(type: Class<*>, names: Array<String>): Field? {
    var current: Class<*>? = type
    while (current != null && current != View::class.java) {
      for (name in names) {
        val field =
            try {
              current.getDeclaredField(name).takeIf { it.type == Boolean::class.javaPrimitiveType }
            } catch (_: Exception) {
              null
            } ?: continue
        try {
          field.isAccessible = true
          return field
        } catch (_: Exception) {}
      }
      current = current.superclass
    }
    return null
  }

  private fun isDebuggable(view: View): Boolean =
      view.context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0

  private const val TAG = "GranularSafeAreas"

  fun isAncestor(ancestor: View, view: View): Boolean {
    var current = view.parent
    while (current != null) {
      if (current === ancestor) return true
      current = current.parent
    }
    return false
  }

  fun areRelated(view: View, other: View): Boolean =
      view === other || isAncestor(view, other) || isAncestor(other, view)

  private fun windowType(root: View): Int = (root.layoutParams as? WindowManager.LayoutParams)?.type ?: 0

  /**
   * Whether `view` is drawn on top of `other`: in a window above `other`'s (a Modal over the activity), or, in the same
   * window, after it where their branches meet: higher Z (elevation), then later among the children. Neither one may
   * contain the other. Allocates nothing.
   */
  fun isDrawnAbove(view: View, other: View): Boolean {
    if (!view.isAttachedToWindow || !other.isAttachedToWindow) return false
    val root = view.rootView
    val otherRoot = other.rootView
    if (root !== otherRoot) return windowType(root) > windowType(otherRoot)
    // Up to the same depth, then up together until they share a parent: the branches that meet there.
    var below: View = view
    var otherBelow: View = other
    var depth = depthOf(view)
    var otherDepth = depthOf(other)
    while (depth > otherDepth) {
      below = below.parent as? View ?: return false
      depth--
    }
    while (otherDepth > depth) {
      otherBelow = otherBelow.parent as? View ?: return false
      otherDepth--
    }
    // One contains the other.
    if (below === otherBelow) return false
    while (true) {
      val parent = below.parent
      if (parent === otherBelow.parent) {
        val group = parent as? ViewGroup ?: return false
        if (below.z != otherBelow.z) return below.z > otherBelow.z
        return group.indexOfChild(below) > group.indexOfChild(otherBelow)
      }
      below = parent as? View ?: return false
      otherBelow = otherBelow.parent as? View ?: return false
    }
  }

  private fun depthOf(view: View): Int {
    var depth = 0
    var parent = view.parent
    while (parent is View) {
      depth++
      parent = parent.parent
    }
    return depth
  }
}

/**
 * Views by an id JS gave them, for each React instance: every JS runtime counts its ids up from 1, so views of two
 * instances (two React hosts in one app) mustn't take each other's ids. The latest registration for an id wins. Only
 * used on the UI thread.
 */
internal class GSARegistry<T : View> {
  private val instances = WeakHashMap<Context, SparseArray<WeakReference<T>>>()

  /** Registers `view` under `id`. 0 registers nothing. */
  fun register(id: Int, view: T) {
    if (id == 0) return
    val views = instances.getOrPut(instanceOf(view)) { SparseArray() }
    // A view dropped without unregistering (its React instance torn down) leaves a cleared reference. Swept here, so
    // there are never more entries than views registered at once.
    for (i in views.size() - 1 downTo 0) {
      if (views.valueAt(i).get() == null) views.removeAt(i)
    }
    views.put(id, WeakReference(view))
  }

  /** Unregisters `view` from `id`, unless another view has registered under it since. */
  fun unregister(id: Int, view: T) {
    if (id == 0) return
    val instance = instanceOf(view)
    val views = instances[instance] ?: return
    if (views[id]?.get() === view) views.remove(id)
    if (views.size() == 0) instances.remove(instance)
  }

  /** The view registered under `id` in the React instance `from` belongs to, or `null` (always for 0). */
  operator fun get(from: View, id: Int): T? = if (id == 0) null else instances[instanceOf(from)]?.get(id)?.get()

  private fun instanceOf(view: View): Context =
      (view.context as? ThemedReactContext)?.reactApplicationContext ?: view.context
}

/**
 * The views that draw app UI with a region of its own (`<SafeAreaView accessory>`), by the owner id JS gave them, so views can
 * tell whether it's drawn on top of them.
 */
internal val GSAOwners = GSARegistry<View>()
