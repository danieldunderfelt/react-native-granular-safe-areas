package com.granularsafeareas

import android.view.View
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event

/**
 * A direct event. Its payload is the whole state (insets, a frame, metrics), never a change, so when the JS thread is
 * busy, an event still queued for the same view is replaced by the newer one, and JS never replays states that are
 * already stale. Event listeners on the UI thread (Reanimated's handlers) still see every one. `build` is called
 * while the event is dispatched, so it only captures values, never objects that change afterwards.
 */
internal class GSAEvent(
    surfaceId: Int,
    viewTag: Int,
    private val name: String,
    private val build: WritableMap.() -> Unit,
) : Event<GSAEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = name

  /** A press is an action, not a state: every one counts. */
  override fun canCoalesce(): Boolean = name != BUTTON_PRESS

  // A new map every time: a map is used up when it's handed to C++, and both React Native and an event listener
  // (Reanimated) ask for the data.
  override fun getEventData(): WritableMap = Arguments.createMap().apply(build)

  companion object {
    const val INSETS_CHANGE = "topInsetsChange"
    const val ACCESSORY_CHANGE = "topAccessoryChange"
    const val METRICS_CHANGE = "topMetricsChange"
    const val WINDOW_CHANGE = "topWindowChange"
    const val BUTTON_PRESS = "topButtonPress"

    /** The direct events a view manager exports, by native name. */
    fun constants(vararg names: String): MutableMap<String, Any> =
        names.associateWithTo(mutableMapOf()) { name ->
          mapOf("registrationName" to "on" + name.removePrefix("top"))
        }

    /** Sends `name` from `view` to JS. Returns false when the view isn't mounted in a surface. */
    fun dispatch(view: View, name: String, build: WritableMap.() -> Unit): Boolean {
      val context = view.context as? ReactContext ?: return false
      // Its replacement, `getEventDispatcher(context)`, only exists from React Native 0.85.
      @Suppress("DEPRECATION")
      val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(context, view.id) ?: return false
      dispatcher.dispatchEvent(GSAEvent(UIManagerHelper.getSurfaceId(view), view.id, name, build))
      return true
    }
  }
}
