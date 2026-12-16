import Foundation
import WatchConnectivity
import WidgetKit

// ウォッチ側の持ち物：iPhone から届いた一覧と、送信待ちの頼み。
// - 一覧：applicationContext の ["payload": JSON]。届いたら保存し、未読の数を App Group に書いてコンプリケーションを更新する
// - 頼み：届くならすぐ（sendMessage）、届かなければ transferUserInfo。["request": JSON]
// - 結果：iPhone から ["result": JSON]。送信待ちの印を変える
// 秘密鍵はここにない。署名は iPhone の noroshi がする
@MainActor
final class WatchStore: NSObject, ObservableObject {
  static let shared = WatchStore()

  @Published private(set) var payload: WatchPayload = .empty
  @Published private(set) var outbox: [Outgoing] = []
  @Published private(set) var reachable = false
  @Published private(set) var hasPayload = false

  private static let payloadFile = "payload.json"
  private static let outboxFile = "outbox.json"
  /** 送信待ちを覚えておく数（古い済んだものから捨てる） */
  private static let keepOutbox = 30

  private override init() {
    super.init()
    if let saved: WatchPayload = Self.load(Self.payloadFile), saved.v == WatchSpec.version {
      payload = saved
      hasPayload = true
    }
    outbox = Self.load(Self.outboxFile) ?? []
  }

  func activate() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    session.delegate = self
    session.activate()
  }

  // MARK: 一覧

  private func apply(payloadJSON json: String) {
    guard let data = json.data(using: .utf8),
          let next = try? JSONDecoder().decode(WatchPayload.self, from: data),
          next.v == WatchSpec.version else { return }
    payload = next
    hasPayload = true
    Self.save(next, Self.payloadFile)
    if let shared = SharedStore.defaults {
      shared.set(next.signedIn ? next.unread : 0, forKey: SharedStore.unreadKey)
      shared.set(Date().timeIntervalSince1970, forKey: SharedStore.updatedKey)
    }
    WidgetCenter.shared.reloadAllTimelines()
  }

  func outgoing(for target: String) -> [Outgoing] {
    outbox.filter { $0.request.target == target }
  }

  // MARK: 頼み

  func send(_ action: WatchAction, target: String, text: String) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed.count <= WatchSpec.maxReply else { return }
    let request = WatchRequest(
      v: WatchSpec.version,
      id: UUID().uuidString,
      action: action,
      target: target,
      text: trimmed,
      at: Int(Date().timeIntervalSince1970)
    )
    outbox.append(Outgoing(request: request, state: .queued, error: nil))
    trimOutbox()
    deliver(request)
  }

  /** まだ iPhone に届いていない頼みを取り消す */
  func cancel(_ id: String) {
    guard let i = outbox.firstIndex(where: { $0.id == id }), outbox[i].state == .queued else { return }
    if WCSession.isSupported() {
      for t in WCSession.default.outstandingUserInfoTransfers where Self.requestId(t.userInfo) == id {
        t.cancel()
      }
    }
    outbox.remove(at: i)
    Self.save(outbox, Self.outboxFile)
  }

  /** 失敗したものを送り直す（同じ id。iPhone は済ませた id を覚えていて、二重には送らない） */
  func retry(_ id: String) {
    guard let i = outbox.firstIndex(where: { $0.id == id }), outbox[i].state == .failed else { return }
    outbox[i].state = .queued
    outbox[i].error = nil
    Self.save(outbox, Self.outboxFile)
    deliver(outbox[i].request)
  }

  private func deliver(_ request: WatchRequest) {
    guard WCSession.isSupported(),
          let data = try? JSONEncoder().encode(request),
          let json = String(data: data, encoding: .utf8) else { return }
    let session = WCSession.default
    let message: [String: Any] = ["request": json]
    let id = request.id
    if session.activationState == .activated, session.isReachable {
      session.sendMessage(message, replyHandler: { _ in
        Task { @MainActor in self.mark(id, .waiting) }
      }, errorHandler: { _ in
        Task { @MainActor in self.queueTransfer(["request": json]) }
      })
    } else {
      queueTransfer(message)
    }
    Self.save(outbox, Self.outboxFile)
  }

  private func queueTransfer(_ message: [String: Any]) {
    guard WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    WCSession.default.transferUserInfo(message)
  }

  private func mark(_ id: String, _ state: Outgoing.State, error: String? = nil) {
    guard let i = outbox.firstIndex(where: { $0.id == id }) else { return }
    // 結果（sent・failed）が先に届いていたら、「届いた」で戻さない
    if state == .waiting, outbox[i].state == .sent || outbox[i].state == .failed { return }
    outbox[i].state = state
    outbox[i].error = error
    Self.save(outbox, Self.outboxFile)
  }

  private func apply(resultJSON json: String) {
    guard let data = json.data(using: .utf8),
          let result = try? JSONDecoder().decode(WatchResult.self, from: data),
          result.v == WatchSpec.version else { return }
    switch result.status {
    case .sent: mark(result.id, .sent)
    case .failed: mark(result.id, .failed, error: result.error)
    case .waiting: mark(result.id, .waiting)
    }
  }

  /** 起動したとき・つながったとき：まだ送れていない頼みを送り直す */
  private func resendQueued() {
    let outstanding = Set(WCSession.default.outstandingUserInfoTransfers.compactMap { Self.requestId($0.userInfo) })
    for o in outbox where o.state == .queued && !outstanding.contains(o.id) {
      deliver(o.request)
    }
  }

  private func trimOutbox() {
    let finished = outbox.filter { $0.state == .sent || $0.state == .failed }
    if finished.count > Self.keepOutbox {
      let drop = Set(finished.prefix(finished.count - Self.keepOutbox).map(\.id))
      outbox.removeAll { drop.contains($0.id) }
    }
  }

  private nonisolated static func requestId(_ info: [String: Any]) -> String? {
    guard let json = info["request"] as? String,
          let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    return obj["id"] as? String
  }

  // MARK: 保存（ウォッチの中だけ）

  private static func url(_ name: String) -> URL? {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?.appendingPathComponent(name)
  }

  private static func load<T: Decodable>(_ name: String) -> T? {
    guard let url = url(name), let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(T.self, from: data)
  }

  private static func save<T: Encodable>(_ value: T, _ name: String) {
    guard let url = url(name), let data = try? JSONEncoder().encode(value) else { return }
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }
}

extension WatchStore: WCSessionDelegate {
  /** 届いたものから JSON の文字だけを取り出す（文字にしてから MainActor に渡す） */
  private nonisolated static func parts(_ info: [String: Any]) -> (payload: String?, result: String?) {
    (info["payload"] as? String, info["result"] as? String)
  }

  private func handle(payload: String?, result: String?) {
    if let payload { apply(payloadJSON: payload) }
    if let result { apply(resultJSON: result) }
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    let p = Self.parts(session.receivedApplicationContext)
    let reachable = session.isReachable
    Task { @MainActor in
      self.reachable = reachable
      self.handle(payload: p.payload, result: nil)
      self.resendQueued()
    }
  }

  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    let reachable = session.isReachable
    Task { @MainActor in
      self.reachable = reachable
      if reachable { self.resendQueued() }
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    let p = Self.parts(applicationContext)
    Task { @MainActor in self.handle(payload: p.payload, result: nil) }
  }

  nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    let p = Self.parts(message)
    Task { @MainActor in self.handle(payload: p.payload, result: p.result) }
  }

  nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    // コンプリケーション用に送られた一覧（transferCurrentComplicationUserInfo）もここに届く
    let p = Self.parts(userInfo)
    Task { @MainActor in self.handle(payload: p.payload, result: p.result) }
  }

  nonisolated func session(_ session: WCSession, didFinish userInfoTransfer: WCSessionUserInfoTransfer, error: Error?) {
    guard error == nil, let id = Self.requestId(userInfoTransfer.userInfo) else { return }
    Task { @MainActor in self.mark(id, .waiting) }
  }
}
