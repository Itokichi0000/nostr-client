import ExpoModulesCore
import WatchConnectivity

// Noroshi の Apple Watch（iPhone）：JS の窓口。形は src/nostr/watch/watchSpec.ts と docs/watch-app.md
// - setContext：通知の一覧（WatchPayload の JSON）をウォッチに渡す
// - pendingRequests / ackRequest：預かっている頼み（WatchRequest の JSON）。JS が済ませたら ack で消す
// - sendResult：頼みの結果（WatchResult の JSON）をウォッチに返す
public class NoroshiWatchModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NoroshiWatch")

    Events("onRequest", "onStateChange")

    OnCreate {
      NoroshiWatchSession.shared.activate()
    }

    OnStartObserving {
      NoroshiWatchSession.shared.onRequest = { [weak self] in
        self?.sendEvent("onRequest", [:])
      }
      NoroshiWatchSession.shared.onStateChange = { [weak self] in
        self?.sendEvent("onStateChange", NoroshiWatchSession.shared.state())
      }
    }

    OnStopObserving {
      NoroshiWatchSession.shared.onRequest = nil
      NoroshiWatchSession.shared.onStateChange = nil
    }

    Function("isAvailable") { () -> Bool in
      WCSession.isSupported()
    }

    Function("state") { () -> [String: Any] in
      NoroshiWatchSession.shared.state()
    }

    Function("setContext") { (json: String) in
      NoroshiWatchSession.shared.setContext(json)
    }

    Function("pendingRequests") { () -> [String] in
      NoroshiWatchSession.shared.pendingRequests()
    }

    Function("ackRequest") { (id: String) in
      NoroshiWatchSession.shared.ackRequest(id)
    }

    Function("sendResult") { (json: String) in
      NoroshiWatchSession.shared.sendResult(json)
    }
  }
}
