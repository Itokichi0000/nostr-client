import Foundation

// Noroshi の Tor（iPhone）：Tor の道で開く WebSocket（docs/notes/tor-native.md）。
// React Native の WebSocket（SocketRocket）は URLSession の設定を読まないので、Tor を通らない。
// Tor の道を敷いた起動のときだけ、JS（src/nostr/tor/torWebSocket.ts）がグローバルの WebSocket をこれに替える。
// URLSessionWebSocketTask を、Tor の SOCKS を付けた URLSession で開く。
final class TorWebSocketBridge: NSObject, URLSessionWebSocketDelegate {
  typealias Emit = (String, [String: Any?]) -> Void

  /** 1 つのメッセージの上限（Nostr のイベントはふつう数十 KB まで） */
  private static let maxMessageBytes = 4 * 1024 * 1024
  /** 黙ったリレーとの接続を保つための ping の間（秒） */
  private static let pingInterval: TimeInterval = 25
  /** JS から付けさせない見出し（WebSocket の取り決めの見出し・Host） */
  private static let forbiddenHeaders: Set<String> = [
    "host", "connection", "upgrade", "content-length",
    "sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-accept",
  ]

  private let emit: Emit
  private let lock = NSLock()
  private var tasks: [Int: URLSessionWebSocketTask] = [:]
  private var idsByTask: [Int: Int] = [:]
  private var pings: [Int: DispatchSourceTimer] = [:]
  private let pingQueue = DispatchQueue(label: "noroshi.tor.ws.ping")
  private var session: URLSession?

  init(emit: @escaping Emit) {
    self.emit = emit
    super.init()
  }

  private func currentSession() -> URLSession {
    lock.lock()
    defer { lock.unlock() }
    if let session { return session }
    let configuration = URLSessionConfiguration.ephemeral
    NoroshiTorBoot.applyProxy(to: configuration)
    configuration.waitsForConnectivity = false
    // Tor は回線を作るのに時間がかかる
    configuration.timeoutIntervalForRequest = 90
    let queue = OperationQueue()
    queue.maxConcurrentOperationCount = 1
    queue.name = "noroshi.tor.ws"
    let created = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
    session = created
    return created
  }

  // MARK: - JS から

  func connect(id: Int, url: String, protocols: [String], headers: [String: String]) {
    guard NoroshiTorBoot.isActiveThisLaunch() else {
      failSoon(id, message: "Tor is not active in this launch")
      return
    }
    guard let target = URL(string: url), let scheme = target.scheme?.lowercased(), scheme == "ws" || scheme == "wss",
          target.host != nil else {
      failSoon(id, message: "bad url")
      return
    }
    // 同じ番号の古い接続が残っていれば閉じる
    if let old = take(id) {
      old.cancel(with: .goingAway, reason: nil)
    }

    let session = currentSession()
    let task: URLSessionWebSocketTask
    let extra = headers.filter { !Self.forbiddenHeaders.contains($0.key.lowercased()) }
    if extra.isEmpty {
      task = session.webSocketTask(with: target, protocols: protocols)
    } else {
      var request = URLRequest(url: target)
      request.timeoutInterval = 90
      for (key, value) in extra where key.lowercased() != "sec-websocket-protocol" {
        request.setValue(value, forHTTPHeaderField: key)
      }
      if !protocols.isEmpty {
        request.setValue(protocols.joined(separator: ", "), forHTTPHeaderField: "Sec-WebSocket-Protocol")
      }
      task = session.webSocketTask(with: request)
    }
    task.maximumMessageSize = Self.maxMessageBytes

    lock.lock()
    tasks[id] = task
    idsByTask[task.taskIdentifier] = id
    lock.unlock()

    task.resume()
    receive(id, task)
  }

  func send(id: Int, text: String) {
    guard let task = task(for: id) else { return }
    task.send(.string(text)) { [weak self] error in
      if let error { self?.abandon(id, task, message: error.localizedDescription) }
    }
  }

  func sendBinary(id: Int, base64: String) {
    guard let task = task(for: id) else { return }
    guard let data = Data(base64Encoded: base64) else {
      emit("onWsError", ["id": id, "message": "bad base64"])
      return
    }
    task.send(.data(data)) { [weak self] error in
      if let error { self?.abandon(id, task, message: error.localizedDescription) }
    }
  }

  func close(id: Int, code: Int, reason: String) {
    guard let task = take(id) else { return }
    // ブラウザと同じく、送ってよいのは 1000 と 3000〜4999 だけ（ほかは 1000 にする）
    let allowed = (code == 1000 || (3000...4999).contains(code)) ? code : 1000
    let closeCode = URLSessionWebSocketTask.CloseCode(rawValue: allowed) ?? .normalClosure
    let reasonData = Self.clampReason(reason).data(using: .utf8)
    task.cancel(with: closeCode, reason: reasonData)
    emit("onWsClose", ["id": id, "code": code, "reason": reason, "wasClean": true])
  }

  /** モジュールを捨てるとき */
  func closeAll() {
    lock.lock()
    let all = tasks
    tasks.removeAll()
    idsByTask.removeAll()
    let timers = pings
    pings.removeAll()
    let session = self.session
    self.session = nil
    lock.unlock()
    timers.values.forEach { $0.cancel() }
    all.values.forEach { $0.cancel(with: .goingAway, reason: nil) }
    session?.invalidateAndCancel()
  }

  // MARK: - URLSessionWebSocketDelegate

  func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol negotiated: String?) {
    guard let id = id(for: webSocketTask) else { return }
    startPing(id, webSocketTask)
    emit("onWsOpen", ["id": id, "protocol": negotiated ?? ""])
  }

  func urlSession(
    _ session: URLSession,
    webSocketTask: URLSessionWebSocketTask,
    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
    reason: Data?
  ) {
    guard let id = id(for: webSocketTask), take(id) === webSocketTask else { return }
    let text = reason.flatMap { String(data: $0, encoding: .utf8) } ?? ""
    emit("onWsClose", ["id": id, "code": closeCode.rawValue, "reason": text, "wasClean": true])
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let socket = task as? URLSessionWebSocketTask, let id = id(for: socket), take(id) === socket else { return }
    if let error {
      emit("onWsError", ["id": id, "message": error.localizedDescription])
      emit("onWsClose", ["id": id, "code": 1006, "reason": "", "wasClean": false])
    } else {
      let code = socket.closeCode == .invalid ? 1005 : socket.closeCode.rawValue
      emit("onWsClose", ["id": id, "code": code, "reason": "", "wasClean": true])
    }
  }

  // MARK: - 中のこと

  private func receive(_ id: Int, _ task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      guard let self, self.task(for: id) === task else { return }
      switch result {
      case .success(let message):
        switch message {
        case .string(let text):
          self.emit("onWsMessage", ["id": id, "data": text, "binary": false])
        case .data(let data):
          self.emit("onWsMessage", ["id": id, "data": data.base64EncodedString(), "binary": true])
        @unknown default:
          break
        }
        self.receive(id, task)
      case .failure:
        // 閉じたときも failure が来る。知らせは delegate（didCloseWith・didCompleteWithError）に任せる
        break
      }
    }
  }

  private func startPing(_ id: Int, _ task: URLSessionWebSocketTask) {
    let timer = DispatchSource.makeTimerSource(queue: pingQueue)
    timer.schedule(deadline: .now() + Self.pingInterval, repeating: Self.pingInterval)
    timer.setEventHandler { [weak self, weak task] in
      guard let self, let task, self.task(for: id) === task else { return }
      task.sendPing { [weak self] error in
        if let error { self?.abandon(id, task, message: error.localizedDescription) }
      }
    }
    lock.lock()
    pings[id]?.cancel()
    pings[id] = timer
    lock.unlock()
    timer.resume()
  }

  /** 送れなかった・ping が返らなかった：閉じて知らせる */
  private func abandon(_ id: Int, _ task: URLSessionWebSocketTask, message: String) {
    guard take(id) === task else { return }
    task.cancel()
    emit("onWsError", ["id": id, "message": message])
    emit("onWsClose", ["id": id, "code": 1006, "reason": "", "wasClean": false])
  }

  /** JS が聞きはじめてから知らせる（connect の中ですぐ知らせない） */
  private func failSoon(_ id: Int, message: String) {
    DispatchQueue.main.async { [weak self] in
      self?.emit("onWsError", ["id": id, "message": message])
      self?.emit("onWsClose", ["id": id, "code": 1006, "reason": "", "wasClean": false])
    }
  }

  private func task(for id: Int) -> URLSessionWebSocketTask? {
    lock.lock()
    defer { lock.unlock() }
    return tasks[id]
  }

  private func id(for task: URLSessionTask) -> Int? {
    lock.lock()
    defer { lock.unlock() }
    return idsByTask[task.taskIdentifier]
  }

  /** 表から外す（1 つの接続につき 1 度だけ閉じたと知らせるため） */
  private func take(_ id: Int) -> URLSessionWebSocketTask? {
    lock.lock()
    defer { lock.unlock() }
    guard let task = tasks.removeValue(forKey: id) else { return nil }
    idsByTask.removeValue(forKey: task.taskIdentifier)
    pings.removeValue(forKey: id)?.cancel()
    return task
  }

  /** 閉じるわけは 123 バイトまで（WebSocket の決まり） */
  private static func clampReason(_ reason: String) -> String {
    var out = ""
    for ch in reason {
      let next = out + String(ch)
      if next.utf8.count > 123 { break }
      out = next
    }
    return out
  }
}
