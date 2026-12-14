package com.granularsafeareas

import android.view.View
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event

/**
 * A direct event, sent the way iOS sends them. `build` is called while the event is dispatched, so it only captures
 * values, never objects that change afterwards.
 */
internal class GSAEvent(
    surfaceId: Int,
    viewTag: Int,
    private val name: String,
    private val build: WritableMap.() -> Unit,
) : Event<GSAEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = name

  /**
   * Never coalesced, though each payload but a press is a whole state: React Native sends a coalescable event to JS as
   * a continuous one, whatever its category, so React would handle it at another priority than the same event from
   * iOS. With React Native's default mapping that's default priority, scheduled for later, rather than discrete, with
   * the event: insets, accessories and metrics would apply later than on iOS.
   */
  override fun canCoalesce(): Boolean = false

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
      val surfaceId = UIManagerHelper.getSurfaceId(view)
      if (surfaceId < 0 || view.id == View.NO_ID) return false
      // Its replacement, `getEventDispatcher(context)`, only exists from React Native 0.85.
      @Suppress("DEPRECATION")
      val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(context, view.id) ?: return false
      dispatcher.dispatchEvent(GSAEvent(surfaceId, view.id, name, build))
      return true
    }
  }
}
