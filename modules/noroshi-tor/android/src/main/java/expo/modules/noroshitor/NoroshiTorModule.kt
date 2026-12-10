// JS から見た Tor の窓口（名前は NoroshiTor）。形は docs/notes/tor-native.md。
//
// - getStatus：いまのようす（同期）
// - setEnabled：印を覚える（道を敷き直すのは次の起動から）
// - relaunch：アプリを開き直す
// - イベント onStatus：ようすが変わるたびに
//
// 本体（tor・道の状態）は TorRuntime。ここは渡すだけ
package expo.modules.noroshitor

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class NoroshiTorModule : Module() {
  @Volatile
  private var observing = false

  private val listener: () -> Unit = {
    if (observing) {
      try {
        sendEvent("onStatus", TorRuntime.statusMap(ctx()))
      } catch (_: Throwable) {
      }
    }
  }

  private fun ctx() = TorRuntime.context(appContext.reactContext)

  override fun definition() = ModuleDefinition {
    Name("NoroshiTor")

    Events("onStatus")

    OnCreate { TorRuntime.addListener(listener) }

    OnDestroy { TorRuntime.removeListener(listener) }

    OnStartObserving("onStatus") { observing = true }

    OnStopObserving("onStatus") { observing = false }

    Function("getStatus") {
      TorRuntime.statusMap(ctx())
    }

    AsyncFunction("setEnabled") { on: Boolean ->
      TorRuntime.setEnabled(ctx(), on)
    }

    Function("relaunch") {
      TorRuntime.relaunch(ctx(), appContext.currentActivity)
    }
  }
}
