import Foundation
import WatchConnectivity

// Noroshi の Apple Watch（iPhone）：WCSession を持つ。
// - iPhone → ウォッチ：通知の一覧は updateApplicationContext（いつも最新の 1 つだけ届く）
// - ウォッチ → iPhone：頼みは sendMessage か transferUserInfo の ["request": JSON]。ここで UserDefaults に預かり、
//   JS（src/nostr/watch/watchSync.native.ts）が取り出して済ませ、ackRequest で消す
// - iPhone → ウォッチ：結果は ["result": JSON]。届くならすぐ（sendMessage）、届かなければ transferUserInfo
// 秘密鍵はここを通らない（ウォッチに渡すのは一覧の JSON だけ。署名は JS の署名者がする）
final class NoroshiWatchSession: NSObject, WCSessionDelegate {
  static let shared = NoroshiWatchSession()

  /** 預かる頼みの上限（古いものから捨てる）と、1 つの頼みの大きさの上限 */
  private static let maxPending = 50
  private static let maxRequestBytes = 4096
  private static let pendingKey = "noroshi.watch.pending"

  var onRequest: (() -> Void)?
  var onStateChange: (() -> Void)?

  private let queue = DispatchQueue(label: "noroshi.watch.session")
  private var activated = false
  private var lastContext: String?
  private var lastUnread: Int?

  func activate() {
    guard WCSession.isSupported() else { return }
    queue.sync {
      if activated { return }
      activated = true
      let session = WCSession.default
      session.delegate = self
      session.activate()
    }
  }

  func state() -> [String: Any] {
    guard WCSession.isSupported() else { return ["supported": false] }
    let s = WCSession.default
    return [
      "supported": true,
      "activated": s.activationState == .activated,
      "paired": s.isPaired,
      "installed": s.isWatchAppInstalled,
      "reachable": s.isReachable,
    ]
  }

  // MARK: 一覧を渡す

  func setContext(_ json: String) {
    queue.async {
      self.lastContext = json
      self.pushContext()
    }
  }

  private func pushContext() {
    guard WCSession.isSupported(), let json = lastContext else { return }
    let s = WCSession.default
    guard s.activationState == .activated, s.isPaired, s.isWatchAppInstalled else { return }
    do {
      try s.updateApplicationContext(["payload": json])
    } catch {
      NSLog("[NoroshiWatch] updateApplicationContext failed: %@", error.localizedDescription)
    }
    // 未読の数が変わったら、文字盤のコンプリケーションのために一度だけ起こす（1 日の回数に限りがある）
    let unread = Self.unreadCount(json)
    if let unread, unread != lastUnread, s.isComplicationEnabled, s.remainingComplicationUserInfoTransfers > 0 {
      s.transferCurrentComplicationUserInfo(["payload": json])
    }
    lastUnread = unread
  }

  private static func unreadCount(_ json: String) -> Int? {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    return obj["unread"] as? Int
  }

  // MARK: 頼みを預かる

  func pendingRequests() -> [String] {
    queue.sync { loadPending() }
  }

  func ackRequest(_ id: String) {
    queue.sync {
      let kept = loadPending().filter { Self.requestId($0) != id }
      savePending(kept)
    }
  }

  private func loadPending() -> [String] {
    UserDefaults.standard.stringArray(forKey: Self.pendingKey) ?? []
  }

  private func savePending(_ list: [String]) {
    UserDefaults.standard.set(Array(list.suffix(Self.maxPending)), forKey: Self.pendingKey)
  }

  private static func requestId(_ json: String) -> String? {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    return obj["id"] as? String
  }

  /** 形を軽く確かめて預かる。中身（宛先・文の長さ）は JS が parseRequest で確かめる */
  private func keep(_ payload: [String: Any]) {
    guard let json = payload["request"] as? String,
          json.utf8.count <= Self.maxRequestBytes,
          let id = Self.requestId(json) else { return }
    queue.sync {
      var list = loadPending().filter { Self.requestId($0) != id }
      list.append(json)
      savePending(list)
    }
    DispatchQueue.main.async { self.onRequest?() }
  }

  // MARK: 結果を返す

  func sendResult(_ json: String) {
    guard WCSession.isSupported() else { return }
    let s = WCSession.default
    guard s.activationState == .activated, s.isPaired, s.isWatchAppInstalled else { return }
    let message: [String: Any] = ["result": json]
    if s.isReachable {
      s.sendMessage(message, replyHandler: nil) { _ in
        s.transferUserInfo(message)
      }
    } else {
      s.transferUserInfo(message)
    }
  }

  // MARK: WCSessionDelegate

  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    queue.async { self.pushContext() }
    DispatchQueue.main.async { self.onStateChange?() }
  }

  func sessionDidBecomeInactive(_ session: WCSession) {}

  func sessionDidDeactivate(_ session: WCSession) {
    // ウォッチを付け替えたとき：新しいウォッチにつなぎ直す
    session.activate()
  }

  func sessionWatchStateDidChange(_ session: WCSession) {
    queue.async { self.pushContext() }
    DispatchQueue.main.async { self.onStateChange?() }
  }

  func sessionReachabilityDidChange(_ session: WCSession) {
    DispatchQueue.main.async { self.onStateChange?() }
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    keep(message)
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    keep(message)
    replyHandler(["received": true])
  }

  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    keep(userInfo)
  }
}
