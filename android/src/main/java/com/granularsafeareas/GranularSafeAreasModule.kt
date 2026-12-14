package com.granularsafeareas

import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil

class GranularSafeAreasModule(reactContext: ReactApplicationContext) :
    NativeGranularSafeAreasSpec(reactContext), LifecycleEventListener {

  /**
   * The window's latest metrics as JSON, for the constants: written on the UI thread, read on the JS thread. Kept from
   * the module's creation on, so reading the constants never waits for the UI thread.
   */
  @Volatile private var windowMetrics: String? = null

  /** One subscription per bundled listener. Only used on the UI thread. */
  private var subscribers = 0
  private var invalidated = false

  private val window =
      GSAWindowObserver(reactContext) { json ->
        windowMetrics = json
        if (subscribers > 0) emitOnWindowMetricsChange(json)
        true
      }

  init {
    reactContext.addLifecycleEventListener(this)
    // Seed the constants once. Only an active JS subscription needs pre-draw and fold listeners.
    UiThreadUtil.runOnUiThread { windowMetrics = readWindowMetrics() }
  }

  /**
   * The activity window's metrics, so the first frame is laid out with real regions, the way
   * react-native-safe-area-context's `initialWindowMetrics` is. They're the latest the window reported, without
   * waiting for the UI thread: before its window is first laid out, there are none, and the provider starts from
   * react-native-safe-area-context's insets until it reports.
   */
  override fun getTypedExportedConstants(): MutableMap<String, Any> {
    if (windowMetrics == null && UiThreadUtil.isOnUiThread()) windowMetrics = readWindowMetrics()
    return mutableMapOf("initialWindowMetrics" to (windowMetrics ?: ""))
  }

  private fun readWindowMetrics(): String? {
    val activity = reactApplicationContext.currentActivity ?: return null
    val decor = activity.window?.decorView ?: return null
    return GSAMetrics.forView(decor, activity, GSAMetrics.windowFrame(decor))?.toString()
  }

  override fun getDiagnostics(promise: Promise) {
    UiThreadUtil.runOnUiThread {
      try {
        val activity = reactApplicationContext.currentActivity
        if (subscribers > 0) window.follow(activity)
        promise.resolve(GSAMetrics.diagnostics(activity).toString(2))
      } catch (error: Exception) {
        promise.reject("diagnostics", error)
      }
    }
  }

  override fun observeWindow() {
    UiThreadUtil.runOnUiThread {
      if (invalidated) return@runOnUiThread
      subscribers++
      window.follow(reactApplicationContext.currentActivity)
      // A new monitor reports on attach. Deliver the latest value to a second bundled listener too.
      if (subscribers > 1) window.resetReported()
    }
  }

  override fun stopObservingWindow() {
    UiThreadUtil.runOnUiThread {
      if (subscribers > 0 && --subscribers == 0) window.release()
    }
  }

  override fun refreshWindow() {
    UiThreadUtil.runOnUiThread { window.refresh() }
  }

  override fun onHostResume() {
    if (subscribers == 0) {
      windowMetrics = readWindowMetrics()
      return
    }
    window.follow(reactApplicationContext.currentActivity)
    window.refresh()
  }

  override fun onHostPause() {}

  /** Lets the destroyed activity's window go. The next activity to resume is followed instead. */
  override fun onHostDestroy() {
    window.release()
    windowMetrics = null
  }

  override fun invalidate() {
    reactApplicationContext.removeLifecycleEventListener(this)
    UiThreadUtil.runOnUiThread {
      invalidated = true
      subscribers = 0
      window.stop()
    }
    super.invalidate()
  }

  companion object {
    const val NAME = NativeGranularSafeAreasSpec.NAME
  }
}
