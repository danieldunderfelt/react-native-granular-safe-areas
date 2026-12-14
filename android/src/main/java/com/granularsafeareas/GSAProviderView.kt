package com.granularsafeareas

import android.view.View
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager

/**
 * `SafeAreaScope`'s native view: reports its metrics, in its own coordinates, whenever they change. It registers under
 * the scope's `scopeId`, so the views JS hands the scope's regions measure in it.
 */
class GSAProviderView(private val reactContext: ThemedReactContext) : ReactViewGroup(reactContext) {
  private val monitor =
      GSAMetricsMonitor(this, { reactContext.currentActivity }) { payload ->
        GSAEvent.dispatch(this, GSAEvent.METRICS_CHANGE) { putString("payload", payload) }
      }

  /** The id this provider is registered under, or 0. */
  private var scopeId = 0
  private var paused = false

  internal fun setPaused(value: Boolean) {
    if (paused == value) return
    paused = value
    if (paused) {
      monitor.detach()
    } else {
      // The store could be showing a mock, even if real metrics have not changed.
      monitor.resetReported()
      if (isAttachedToWindow) monitor.attach()
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (!paused) monitor.attach()
  }

  override fun onDetachedFromWindow() {
    monitor.detach()
    super.onDetachedFromWindow()
  }

  /** Re-reads everything and reports if anything changed. Also the `refresh` command. */
  fun refresh() = monitor.refresh()

  /** [refresh], once, for everything coming back to the window together. */
  fun scheduleRefresh() = monitor.scheduleRefresh()

  /** Registers under `value`, for the views JS gives the scope's regions. The latest registration for an id wins. */
  internal fun setScopeId(value: Int) {
    if (value == scopeId) return
    scopes.unregister(scopeId, this)
    scopeId = value
    scopes.register(value, this)
  }

  companion object {
    /** Every mounted provider, by the scope id JS gave it. */
    private val scopes = GSARegistry<GSAProviderView>()

    /**
     * The provider registered under `scopeId` in `view`'s React instance, while it's mounted: the space the views JS
     * hands that scope's regions measure in, wherever they are. JS picks the regions from React context, and only it
     * knows which scope that is: a Modal's content is in a window of its own, and a scope around part of the app isn't
     * where views outside it are. `null` for 0.
     */
    fun forScope(view: View, scopeId: Int): GSAProviderView? = scopes[view, scopeId]
  }
}

class GSAProviderViewManager : ReactViewManager() {
  // Older RN releases also enable recycling on subclasses. These views own per-mount observers and reports.
  override fun prepareToRecycleView(reactContext: ThemedReactContext, view: ReactViewGroup): ReactViewGroup? = null

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext): ReactViewGroup = GSAProviderView(context)

  @ReactProp(name = "paused")
  fun setPaused(view: ReactViewGroup, value: Boolean) {
    (view as? GSAProviderView)?.setPaused(value)
  }

  @ReactProp(name = "scopeId", defaultInt = 0)
  fun setScopeId(view: ReactViewGroup, value: Int) {
    (view as? GSAProviderView)?.setScopeId(value)
  }

  override fun onDropViewInstance(view: ReactViewGroup) {
    (view as? GSAProviderView)?.setScopeId(0)
    super.onDropViewInstance(view)
  }

  override fun receiveCommand(root: ReactViewGroup, commandId: String, args: ReadableArray?) {
    if (commandId == "refresh") (root as? GSAProviderView)?.refresh()
    else super.receiveCommand(root, commandId, args)
  }

  override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
      (super.getExportedCustomDirectEventTypeConstants() ?: mutableMapOf()).apply {
        putAll(GSAEvent.constants(GSAEvent.METRICS_CHANGE))
      }

  companion object {
    const val NAME = "GranularSafeAreaProviderView"
  }
}
