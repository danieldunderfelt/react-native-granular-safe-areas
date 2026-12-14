package com.granularsafeareas

fun checkNative() {
  val attempts = mutableListOf<String>()
  var dispatcherReady = false
  val delivery = GSAMetricsDelivery {
    attempts.add(it)
    dispatcherReady
  }
  delivery.send("portrait")
  check(delivery.needsRetry && delivery.reported == null)
  dispatcherReady = true
  delivery.send("portrait")
  delivery.send("portrait")
  check(attempts == listOf("portrait", "portrait"))
  check(!delivery.needsRetry && delivery.reported == "portrait")
  dispatcherReady = false
  delivery.send("landscape")
  check(delivery.needsRetry && delivery.reported == "portrait")
  dispatcherReady = true
  delivery.send("resized")
  check(!delivery.needsRetry && delivery.reported == "resized")
  delivery.reset()
  delivery.send("resized")
  check(attempts.takeLast(3) == listOf("landscape", "resized", "resized"))

  val axis = GSAPaddingAxis()
  check(!axis.update(100f, 144f, 0f, 0f, 0.5f))
  for (step in listOf(5f, 12f, 14f, 12f, 12f)) {
    check(axis.update(100f, 144f + step, 0f, step, 0.5f))
  }
  check(!axis.update(110f, 166f, 0f, 12f, 0.5f))
  check(axis.update(106f, 166f, 4f, 12f, 0.5f))
  check(!axis.update(102f, 166f, 4f, 16f, 0.5f))
  axis.reset()
  check(!axis.update(102f, 166f, 4f, 16f, 0.5f))
}
