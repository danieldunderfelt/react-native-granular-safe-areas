package com.granularsafeareas

import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UIManager
import com.facebook.react.bridge.UIManagerListener
import com.facebook.react.common.annotations.UnstableReactNativeAPI
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.common.UIManagerType
import java.lang.ref.WeakReference
import java.util.WeakHashMap

/**
 * Counts React Native's mounting transactions, so static views measure after each one, as they do on iOS: any of them
 * can move a view without touching it, by resizing or moving an ancestor. React Native lays its views out itself, so
 * no Android layout pass follows to say so.
 */
@OptIn(UnstableReactNativeAPI::class)
internal class GSAMounts private constructor(manager: UIManager) : UIManagerListener {
  // The Fabric listener supplies a UI manager but no surface id. Independent React instances can still be isolated.
  private val manager = WeakReference(manager)
  private var attached = 0
  var count = 0
    private set

  companion object {
    private val watched = WeakHashMap<UIManager, GSAMounts>()

    fun watch(context: ReactContext): GSAMounts? {
      val uiManager = UIManagerHelper.getUIManager(context, UIManagerType.FABRIC) ?: return null
      return watched.getOrPut(uiManager) {
        GSAMounts(uiManager).also { uiManager.addUIManagerEventListener(it) }
      }.also { it.attached++ }
    }
  }

  fun release() {
    if (--attached != 0) return
    val uiManager = manager.get() ?: return
    uiManager.removeUIManagerEventListener(this)
    watched.remove(uiManager)
  }

  override fun didMountItems(uiManager: UIManager) {
    count++
  }

  override fun willDispatchViewUpdates(uiManager: UIManager) {}

  override fun willMountItems(uiManager: UIManager) {}

  override fun didDispatchMountItems(uiManager: UIManager) {}

  override fun didScheduleMountItems(uiManager: UIManager) {}
}
