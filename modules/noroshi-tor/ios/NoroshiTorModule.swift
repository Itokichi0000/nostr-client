import ExpoModulesCore

// Noroshi の Tor（iPhone）：JS の窓口（requireOptionalNativeModule("NoroshiTor")。形は docs/notes/tor-native.md）
public class NoroshiTorModule: Module {
  private var bridge: TorWebSocketBridge?

  public func definition() -> ModuleDefinition {
    Name("NoroshiTor")

    Events("onStatus", "onWsOpen", "onWsMessage", "onWsError", "onWsClose")

    OnCreate {
      self.bridge = TorWebSocketBridge { [weak self] name, body in
        self?.sendEvent(name, body)
      }
      NoroshiTorManager.shared.onChange = { [weak self] in
        self?.sendEvent("onStatus", NoroshiTorStatus.current().mapValues { Optional($0) })
      }
    }

    OnDestroy {
      NoroshiTorManager.shared.onChange = nil
      self.bridge?.closeAll()
      self.bridge = nil
    }

    Function("getStatus") { () -> [String: Any] in
      NoroshiTorStatus.current()
    }

    // 印を覚えるだけ。道を敷くのは次の起動の +load（今回の起動で敷いていなければ restart-required を返す）。
    // オフにしても、今回の起動は Tor のまま（tor は止めない。needsRestart）
    AsyncFunction("setEnabled") { (on: Bool) -> [String: Any] in
      NoroshiTorBoot.setEnabled(on)
      if on && NoroshiTorBoot.isActiveThisLaunch() {
        NoroshiTorManager.shared.start()
      }
      let status = NoroshiTorStatus.current()
      self.sendEvent("onStatus", status.mapValues { Optional($0) })
      return status
    }

    // iPhone では何もしない（アプリが自分を開き直すことはできない。JS が「閉じて開き直して」と出す）
    Function("relaunch") {}

    Function("wsConnect") { (id: Int, url: String, protocols: [String], headers: [String: String]) in
      guard let bridge = self.bridge else { return }
      bridge.connect(id: id, url: url, protocols: protocols, headers: headers)
    }

    Function("wsSend") { (id: Int, text: String) in
      guard let bridge = self.bridge else { return }
      bridge.send(id: id, text: text)
    }

    Function("wsSendBinary") { (id: Int, base64: String) in
      guard let bridge = self.bridge else { return }
      bridge.sendBinary(id: id, base64: base64)
    }

    Function("wsClose") { (id: Int, code: Int, reason: String) in
      guard let bridge = self.bridge else { return }
      bridge.close(id: id, code: code, reason: reason)
    }
  }
}

/** JS に渡すようす（NativeStatus） */
enum NoroshiTorStatus {
  static func current() -> [String: Any] {
    let enabled = NoroshiTorBoot.isEnabled()
    let active = NoroshiTorBoot.isActiveThisLaunch()
    var phase = "off"
    var progress = 0
    var reason: Any = NSNull()
    if active {
      let snapshot = NoroshiTorManager.shared.snapshot()
      phase = snapshot["phase"] as? String ?? "failed"
      progress = (snapshot["progress"] as? NSNumber)?.intValue ?? 0
      reason = snapshot["reason"] ?? NSNull()
      // tor を起こす前（didFinishLaunching より前）に聞かれたとき
      if phase == "off" { phase = "starting" }
    } else if enabled {
      // オンにしたが、今回の起動では道を敷いていない：開き直すまで通さない
      phase = "failed"
      reason = "restart-required"
    }
    let routed = active && phase == "connected"
    return [
      "enabled": enabled,
      "phase": phase,
      "progress": progress,
      "reason": reason,
      "routes": [
        "websocket": routed,
        "fetch": routed,
        "images": routed,
        // 動画（AVPlayer）は URLSession の設定を読まないので、Tor に通せない
        "video": false,
      ],
      "needsRestart": active && !enabled,
      "activeThisLaunch": active,
    ]
  }
}
