package com.granularsafeareas

/** A missing dispatcher at first layout must not consume the update. Retry the latest snapshot before drawing. */
internal class GSAMetricsDelivery(private val dispatch: (String) -> Boolean) {
  var reported: String? = null
    private set
  var needsRetry = false
    private set

  fun reset() {
    reported = null
    needsRetry = true
  }

  fun send(json: String) {
    needsRetry = json != reported && !dispatch(json)
    if (!needsRetry) reported = json
  }
}
