package com.granularsafeareas

import android.app.Activity
import android.graphics.RectF
import android.view.View
import android.view.ViewTreeObserver
import com.facebook.react.bridge.ReactContext
import com.facebook.react.uimanager.ThemedReactContext
import java.lang.ref.WeakReference
import java.util.WeakHashMap

/**
 * Follows one view's metrics (a provider, or the activity's window) and reports them as JSON whenever they change.
 *
 * It checks before every frame, the way react-native-safe-area-context does: insets, the view's place in its window
 * and the window's size all show up there, whatever changed them. A cheap comparison of what the metrics depend on
 * comes first; the metrics are only built and compared when that changed.
 *
 * With `window`, `view` is a window's root view, and the metrics are the window's, in the coordinates JS measures
 * views in ([GSAMetrics.windowFrame]).
 */
internal class GSAMetricsMonitor(
    private val view: View,
    private val activity: () -> Activity?,
    private val window: Boolean = false,
    onChange: (String) -> Boolean,
) {
  private var observer: ViewTreeObserver? = null
  private var unsubscribeFolds: (() -> Unit)? = null
  private val inputs = GSAMetrics.Inputs()
  private val frame = RectF()
  private val delivery = GSAMetricsDelivery(onChange)
  private var refreshScheduled = false
  private val preDraw =
      ViewTreeObserver.OnPreDrawListener {
        check(force = false)
        true
      }

  /** The latest metrics reported, if any. */
  val latest: String?
    get() = delivery.reported

  fun attach() {
    detach()
    observer = view.viewTreeObserver.also { it.addOnPreDrawListener(preDraw) }
    activity()?.let { unsubscribeFolds = GSAFolds.subscribe(it) { check(force = true) } }
    check(force = true)
  }

  fun detach() {
    if (refreshScheduled) {
      GSAViews.mainHandler.removeCallbacks(scheduledRefresh)
      refreshScheduled = false
    }
    observer?.let { if (it.isAlive) it.removeOnPreDrawListener(preDraw) }
    view.viewTreeObserver.let { if (it.isAlive) it.removeOnPreDrawListener(preDraw) }
    observer = null
    unsubscribeFolds?.invoke()
    unsubscribeFolds = null
    inputs.reset()
  }

  /** Re-reads everything. Reports only if something changed. */
  fun refresh() = check(force = true)

  /** [refresh], once, after everything happening now: views coming back to the window together share it. */
  fun scheduleRefresh() {
    if (observer == null || refreshScheduled) return
    refreshScheduled = true
    GSAViews.mainHandler.post(scheduledRefresh)
  }

  private val scheduledRefresh = Runnable {
    refreshScheduled = false
    refresh()
  }

  /** Reports the current metrics even if they didn't change: for a new listener. */
  fun resetReported() {
    delivery.reset()
    check(force = true)
  }

  private fun check(force: Boolean) {
    if (observer == null || !view.isAttachedToWindow) return
    if (window) GSAMetrics.windowFrame(view, frame) else GSAMetrics.frameInWindow(view, frame)
    if (!inputs.update(view, frame) && !force && !delivery.needsRetry) return
    val json = GSAMetrics.forView(view, activity(), frame)?.toString() ?: return
    delivery.send(json)
  }
}

/**
 * Follows the activity's window for one React instance (its module), for apps without a provider: the decor view's
 * metrics, which are the window's. Every instance has its own, so two React hosts in one app neither silence nor stop
 * each other. It holds the activity weakly, and lets its window go once the activity is destroyed or finishing, so an
 * activity that's gone isn't kept alive by a React host that outlives it. Only used on the UI thread.
 */
internal class GSAWindowObserver(private val context: ReactContext, private val onChange: (String) -> Boolean) {
  private var monitor: GSAMetricsMonitor? = null
  private var decor: View? = null
  private var activity: WeakReference<Activity>? = null
  private var stopped = false
  private val attachListener =
      object : View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(v: View) {
          monitor?.attach()
        }

        override fun onViewDetachedFromWindow(v: View) {
          monitor?.detach()
          // A finishing activity's window doesn't come back.
          val activity = activity?.get()
          if (activity == null || activity.isFinishing || activity.isDestroyed) release()
        }
      }

  /** The window's latest metrics, while it's followed. */
  val latest: String?
    get() = monitor?.latest

  /** The view the window's metrics are reported in, while it's followed: views outside any scope measure in it. */
  val view: View?
    get() = decor

  /** Follows `activity`'s window: the activity can be replaced while the app runs. Reports its current metrics. */
  fun follow(activity: Activity?) {
    if (stopped) return
    observers[context] = WeakReference(this)
    val view = activity?.window?.decorView ?: return
    if (view === decor) return
    release()
    val reference = WeakReference(activity)
    this.activity = reference
    decor = view
    val next = GSAMetricsMonitor(view, { reference.get() }, window = true, onChange = onChange)
    monitor = next
    view.addOnAttachStateChangeListener(attachListener)
    if (view.isAttachedToWindow) next.attach()
  }

  fun refresh() {
    monitor?.refresh()
  }

  fun scheduleRefresh() {
    monitor?.scheduleRefresh()
  }

  /** Reports the current metrics even if they didn't change: for a new listener. */
  fun resetReported() {
    monitor?.resetReported()
  }

  /** Stops following the window and lets it go, until [follow] is called again. */
  fun release() {
    monitor?.detach()
    decor?.removeOnAttachStateChangeListener(attachListener)
    monitor = null
    decor = null
    activity = null
  }

  /** Stops for good: the React instance is going away. */
  fun stop() {
    stopped = true
    release()
    if (observers[context]?.get() === this) observers.remove(context)
  }

  companion object {
    private val observers = WeakHashMap<ReactContext, WeakReference<GSAWindowObserver>>()

    /** The observer of the React instance `view` belongs to, once its module has started following the window. */
    fun of(view: View): GSAWindowObserver? {
      val context = (view.context as? ThemedReactContext)?.reactApplicationContext ?: view.context as? ReactContext
      return context?.let { observers[it]?.get() }
    }
  }
}
