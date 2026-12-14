package com.granularsafeareas

import android.app.Activity
import android.graphics.Rect
import android.util.Log
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowLayoutInfo
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** A fold or hinge of the display, in the activity's window coordinates, in pixels. */
internal data class GSAFold(
    val bounds: Rect,
    /** A fold half open, or a hinge that separates the display: it divides the app. */
    val active: Boolean,
    val state: String,
    val orientation: String,
    val occlusion: String,
    val separating: Boolean,
)

/**
 * Folds and hinges, from Jetpack WindowManager, for each activity something listens to: collected while anyone
 * listens, and each listener hears about every change of its own activity's folds. Only used on the UI thread.
 */
internal object GSAFolds {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

  /** What's followed for an activity while anyone listens. The last listener to leave stops it and lets it go. */
  private class Collector {
    val listeners = LinkedHashSet<() -> Unit>()
    var latest: WindowLayoutInfo? = null
    var job: Job? = null
  }

  private val collectors = HashMap<Activity, Collector>()

  /** Bumped on every change, so watchers can tell cheaply whether anything changed. */
  var version = 0
    private set

  /** The folds of `activity` right now, in its window's coordinates. */
  fun current(activity: Activity?): List<GSAFold> {
    activity ?: return emptyList()
    val info =
        collectors[activity]?.latest
            ?: try {
              WindowInfoTracker.getOrCreate(activity).getCurrentWindowLayoutInfo(activity)
            } catch (error: Exception) {
              unavailable(error)
              null
            } catch (error: LinkageError) {
              unavailable(error)
              null
            }
    return info?.displayFeatures?.filterIsInstance<FoldingFeature>()?.map(::foldOf) ?: emptyList()
  }

  /** Follows `activity`'s folds while `listener` is subscribed. Returns the unsubscribe function. */
  fun subscribe(activity: Activity, listener: () -> Unit): () -> Unit {
    var collector = collectors[activity]
    val start = collector == null
    if (collector == null) {
      collector = Collector()
      collectors[activity] = collector
    }
    collector.listeners.add(listener)
    if (start) collector.job = collect(activity, collector)
    return {
      if (collector.listeners.remove(listener) && collector.listeners.isEmpty()) {
        collector.job?.cancel()
        collector.job = null
        if (collectors[activity] === collector) collectors.remove(activity)
      }
    }
  }

  private fun collect(activity: Activity, collector: Collector): Job =
      scope.launch {
        try {
          WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { info ->
            if (info != collector.latest) {
              collector.latest = info
              version++
              collector.listeners.toList().forEach { it() }
            }
          }
        } catch (cancelled: CancellationException) {
          throw cancelled
        } catch (error: Exception) {
          unavailable(error)
        } catch (error: LinkageError) {
          // A device's window extensions built against another version of the library.
          unavailable(error)
        }
      }

  private var warned = false

  /** The device's window extensions failed: there are no folds to report. Said once. */
  private fun unavailable(error: Throwable) {
    if (warned) return
    warned = true
    Log.w("GranularSafeAreas", "Folds and hinges can't be read on this device.", error)
  }

  private fun foldOf(feature: FoldingFeature) =
      GSAFold(
          bounds = Rect(feature.bounds),
          active = feature.state == FoldingFeature.State.HALF_OPENED || feature.isSeparating,
          state = feature.state.toString(),
          orientation = feature.orientation.toString(),
          occlusion = feature.occlusionType.toString(),
          separating = feature.isSeparating,
      )
}
