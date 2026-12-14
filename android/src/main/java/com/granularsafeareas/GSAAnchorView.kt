package com.granularsafeareas

import android.graphics.RectF
import android.view.View
import android.view.ViewTreeObserver
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager

/**
 * An empty view in a screen. It reports whether its screen is showing: in a window (react-native-screens takes the
 * screens that aren't showing out of it: the screens below the top of a stack, unselected tabs), and neither hidden nor
 * fully transparent through an ancestor (a screen kept mounted with `opacity: 0` or `display: 'none'`). Android has no
 * place for a system back button, so it never shows one.
 */
class GSAAnchorView(context: ThemedReactContext) : ReactViewGroup(context) {
  /** What JS currently believes. JS assumes "showing" until told otherwise, so the first frame is already right. */
  private var reportedInWindow = true
  private var checkScheduled = false
  private var observer: ViewTreeObserver? = null
  /** Set once React Native has dropped the view: there's no one left to tell. */
  internal var dropped = false
  /** Scratch, so checking allocates nothing. */
  private val bounds = RectF()

  /** Before every frame: an ancestor's visibility or alpha can change without the anchor moving. */
  private val preDraw =
      ViewTreeObserver.OnPreDrawListener {
        if (isShowing() != reportedInWindow) scheduleCheck()
        true
      }

  private val check = Runnable {
    checkScheduled = false
    if (dropped) return@Runnable
    val inWindow = isShowing()
    if (inWindow != reportedInWindow &&
        GSAEvent.dispatch(this, GSAEvent.WINDOW_CHANGE) {
          putBoolean("inWindow", inWindow)
          putBoolean("slotOccupied", false)
          putBoolean("canReleaseDisabled", true)
        }) {
      reportedInWindow = inWindow
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    observer = viewTreeObserver.also { it.addOnPreDrawListener(preDraw) }
    scheduleCheck()
  }

  override fun onDetachedFromWindow() {
    for (target in listOfNotNull(observer, viewTreeObserver)) {
      if (target.isAlive) target.removeOnPreDrawListener(preDraw)
    }
    observer = null
    super.onDetachedFromWindow()
    scheduleCheck()
  }

  /**
   * In a window, no ancestor hidden or fully transparent, and drawn inside the window and any clipping ancestors (so a
   * screen slid off screen with `translateY` or collapsed with `scale: 0` stops owning the system back button).
   */
  private fun isShowing(): Boolean {
    if (!isAttachedToWindow) return false
    val root = rootView
    var ancestor = parent as? View
    while (ancestor != null) {
      if (ancestor.visibility != View.VISIBLE || ancestor.alpha < 0.01f) return false
      ancestor = ancestor.parent as? View
    }
    if (width <= 0 || height <= 0 || root.width <= 0 || root.height <= 0) return true
    // One walk up to the window, where the anchor is drawn, checked against each clipping ancestor on the way.
    val rect = bounds
    rect.set(0f, 0f, width.toFloat(), height.toFloat())
    var node: View = this
    while (node !== root) {
      val up = node.parent as? View ?: return false
      GSAViews.toParent(rect, node, up, laidOut = false)
      node = up
      if (node !== root &&
          GSAViews.clips(node) &&
          !rect.intersects(0f, 0f, node.width.toFloat(), node.height.toFloat())) {
        return false
      }
    }
    return rect.intersects(0f, 0f, root.width.toFloat(), root.height.toFloat())
  }

  /** After everything happening now: a screen detached and attached again in one go never left. */
  private fun scheduleCheck() {
    if (checkScheduled || dropped) return
    checkScheduled = true
    GSAViews.mainHandler.post(check)
  }
}

class GSAAnchorViewManager : ReactViewManager() {
  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext): ReactViewGroup = GSAAnchorView(context)

  /** The system back button to show. There's no place for one on Android. */
  @Suppress("UNUSED_PARAMETER")
  @ReactProp(name = "button")
  fun setButton(view: ReactViewGroup, button: ReadableMap?) {}

  /** The space the button's frame is in. With no button to place, there's nothing to measure in it. */
  @Suppress("UNUSED_PARAMETER")
  @ReactProp(name = "scopeId", defaultInt = 0)
  fun setScopeId(view: ReactViewGroup, value: Int) {}

  override fun onDropViewInstance(view: ReactViewGroup) {
    (view as? GSAAnchorView)?.dropped = true
    super.onDropViewInstance(view)
  }

  override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
      (super.getExportedCustomDirectEventTypeConstants() ?: mutableMapOf()).apply {
        putAll(GSAEvent.constants(GSAEvent.WINDOW_CHANGE, GSAEvent.BUTTON_PRESS))
      }

  companion object {
    const val NAME = "GranularSafeAreaAnchor"
  }
}
