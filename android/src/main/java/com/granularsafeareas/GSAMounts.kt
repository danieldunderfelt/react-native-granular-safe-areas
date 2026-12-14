package com.granularsafeareas

import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UIManager
import com.facebook.react.bridge.UIManagerListener
import com.facebook.react.common.annotations.UnstableReactNativeAPI
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.common.UIManagerType
import java.util.WeakHashMap

/**
 * Counts React Native's mounting transactions, so static views measure after each one, as they do on iOS: any of them
 * can move a view without touching it, by resizing or moving an ancestor. React Native lays its views out itself, so
 * no Android layout pass follows to say so.
 */
@OptIn(UnstableReactNativeAPI::class)
internal object GSAMounts : UIManagerListener {
  /** Bumped after every mounting transaction, in any React instance. Only used on the UI thread. */
  var count = 0
    private set

  private val watched = WeakHashMap<UIManager, Boolean>()

  /**
   * Counts the transactions of `context`'s React instance from now on. Returns false when its UI manager can't be found,
   * so the caller can't rely on the count.
   */
  fun watch(context: ReactContext): Boolean {
    val uiManager = UIManagerHelper.getUIManager(context, UIManagerType.FABRIC) ?: return false
    if (watched.put(uiManager, true) == null) uiManager.addUIManagerEventListener(this)
    return true
  }

  override fun didMountItems(uiManager: UIManager) {
    count++
  }

  override fun willDispatchViewUpdates(uiManager: UIManager) {}

  override fun willMountItems(uiManager: UIManager) {}

  override fun didDispatchMountItems(uiManager: UIManager) {}

  override fun didScheduleMountItems(uiManager: UIManager) {}
}
