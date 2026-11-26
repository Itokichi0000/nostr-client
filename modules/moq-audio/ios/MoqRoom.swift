// 1 つの部屋の声を聞く（iPhone）。作りは Web 版（src/nostr/audioRooms/moqTransport.web.ts）と同じ：
//  - 声のサーバーに <streaming>/<名前空間>?jwt=<札> でつなぐ（QUIC。Nests は WebSocket を受けないので試さない）
//  - サーバーが知らせる名前（話す人の公開鍵）ごとに、目録（catalog.json）を読んで Opus を音に戻し、鳴らす
//  - 声の大きさ（RMS）を 0.25 秒ごとに JavaScript へ知らせる（「話している」の判断は JavaScript の側）
// moq-ffi は端末のマイク・スピーカーを使わないので、鳴らすのは AVAudioEngine（話す人ごとに AVAudioPlayerNode）。
import AVFoundation
import Foundation

/// 同時に聞く声の上限（Web 版の MAX_WATCHED と同じ）
private let maxSpeakers = 30
/// 鳴らす前にためる数（20ms × 3）。少しためて、届く間のゆらぎで途切れないようにする
private let startAfter = 3
/// たまりすぎたら捨てる数（20ms × 15 = 0.3 秒）。遅れが積もらないようにする
private let dropAbove = 15
private let sampleRate = 48_000.0

final class MoqRoom {
  let session: Int
  private let identity: String
  private let emit: (String, [String: Any]) -> Void

  private let lock = NSLock()
  private var closed = false
  private var client: MoqClient?
  private var moq: MoqSession?
  private var announce: MoqAnnounceConsumer?
  private var tasks: [Task<Void, Never>] = []
  private var speakers: [String: Speaker] = [:]
  private var timer: DispatchSourceTimer?
  private var lastLevelsEmpty = true

  private let engine = AVAudioEngine()
  private let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)!

  init(identity: String, session: Int, emit: @escaping (String, [String: Any]) -> Void) {
    self.identity = identity
    self.session = session
    self.emit = emit
  }

  func connect(url: String) async throws {
    let audio = AVAudioSession.sharedInstance()
    try audio.setCategory(.playback, mode: .spokenAudio)
    try audio.setActive(true)
    _ = engine.mainMixerNode
    engine.prepare()
    try engine.start()

    let c = MoqClient()
    try? c.setWebsocketEnabled(enabled: false)
    if isClosed { c.cancel(); return }
    lock.lock(); client = c; lock.unlock()
    let s = try await c.connect(url: url)
    lock.lock()
    if closed { lock.unlock(); s.shutdown(); return }
    moq = s
    lock.unlock()

    let ann = try s.consume().announced(config: MoqAnnounceConfig())
    lock.lock(); announce = ann; lock.unlock()

    track(Task { [weak self] in await self?.followAnnounced(ann) })
    track(Task { [weak self] in await self?.followStatus(s) })
    track(Task { [weak self] in await self?.waitClosed(s) })
    startLevels()
  }

  func close() {
    lock.lock()
    if closed { lock.unlock(); return }
    closed = true
    let all = Array(speakers.values)
    speakers.removeAll()
    let ts = tasks
    tasks.removeAll()
    let ann = announce, s = moq, c = client
    let t = timer
    timer = nil
    lock.unlock()

    t?.cancel()
    ts.forEach { $0.cancel() }
    ann?.cancel()
    all.forEach { $0.stop(engine) }
    s?.shutdown()
    c?.cancel()
    engine.stop()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private var isClosed: Bool {
    lock.lock()
    defer { lock.unlock() }
    return closed
  }

  private func track(_ t: Task<Void, Never>) {
    lock.lock()
    if closed { lock.unlock(); t.cancel(); return }
    tasks.append(t)
    lock.unlock()
  }

  private func send(_ name: String, _ body: [String: Any]) {
    if isClosed { return }
    var b = body
    b["session"] = session
    emit(name, b)
  }

  // MARK: - つながり

  private func followStatus(_ s: MoqSession) async {
    while !Task.isCancelled {
      guard let st = try? await s.status() else { return }
      send("onStatus", ["status": st == .connected ? "connected" : "disconnected"])
    }
  }

  private func waitClosed(_ s: MoqSession) async {
    var reason = "closed"
    do { try await s.closed() } catch { reason = String(describing: error) }
    if !isClosed { send("onClosed", ["reason": reason]) }
  }

  // MARK: - 話す人

  private func followAnnounced(_ ann: MoqAnnounceConsumer) async {
    while !Task.isCancelled {
      let update: MoqAnnounceUpdate?
      do { update = try await ann.next() } catch { return }
      guard let u = update else { return }
      let path = u.prefix()
      if u.active() { addSpeaker(path) } else { removeSpeaker(path) }
    }
  }

  private func addSpeaker(_ path: String) {
    guard isHex64(path), path != identity else { return }
    lock.lock()
    if closed || speakers[path] != nil || speakers.count >= maxSpeakers { lock.unlock(); return }
    guard let s = moq else { lock.unlock(); return }
    let sp = Speaker()
    speakers[path] = sp
    lock.unlock()

    engine.attach(sp.player)
    engine.connect(sp.player, to: engine.mainMixerNode, format: format)
    sp.task = Task { [weak self] in await self?.listen(path, sp, s) }
  }

  private func removeSpeaker(_ path: String) {
    lock.lock()
    let sp = speakers.removeValue(forKey: path)
    lock.unlock()
    sp?.stop(engine)
  }

  /// 1 人の声を聞き続ける。途中で切れたら（遅れすぎ・放送のやり直し）、間をあけて読み直す
  private func listen(_ path: String, _ sp: Speaker, _ s: MoqSession) async {
    var wait: UInt64 = 500_000_000
    while !Task.isCancelled && !isClosed {
      do {
        let ann = try s.consume().announcedBroadcast(path: path)
        sp.hold { ann.cancel() }
        let bc = try await ann.available()
        let cat = try await bc.subscribeCatalog()
        sp.hold { cat.cancel() }
        guard let catalog = try await cat.next(), let (name, audio) = catalog.audio.first(where: { $0.value.codec == "opus" }) ?? catalog.audio.first else {
          try await Task.sleep(nanoseconds: 1_000_000_000)
          continue
        }
        let output = MoqAudioDecoderOutput(format: .f32, sampleRate: UInt32(sampleRate), channels: 1, maxAgeUs: 300_000)
        let consumer = try await bc.decodeAudio(name: name, catalogAudio: audio, output: output)
        sp.hold { consumer.cancel() }
        wait = 500_000_000
        while let frame = try await consumer.next() {
          if Task.isCancelled { return }
          play(frame.data, sp)
        }
      } catch {
        // 遅れすぎ（too far behind）・放送のやり直しなど。読み直す
      }
      if Task.isCancelled { return }
      try? await Task.sleep(nanoseconds: wait)
      wait = min(wait * 2, 8_000_000_000)
    }
  }

  private func play(_ data: Data, _ sp: Speaker) {
    let count = data.count / MemoryLayout<Float>.size
    guard count > 0 else { return }
    var sum: Float = 0
    data.withUnsafeBytes { raw in
      let f = raw.bindMemory(to: Float.self)
      for i in 0..<count { sum += f[i] * f[i] }
    }
    sp.addLevel((sum / Float(count)).squareRoot())

    if sp.queued() > dropAbove { return }
    guard let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)) else { return }
    buf.frameLength = AVAudioFrameCount(count)
    data.withUnsafeBytes { raw in
      if let src = raw.baseAddress, let dst = buf.floatChannelData?[0] {
        memcpy(dst, src, count * MemoryLayout<Float>.size)
      }
    }
    if !engine.isRunning { try? engine.start() }
    let n = sp.enqueue()
    sp.player.scheduleBuffer(buf) { [weak sp] in sp?.dequeue() }
    if !sp.playing && n >= startAfter {
      sp.playing = true
      sp.player.play()
    }
  }

  // MARK: - 声の大きさ

  private func startLevels() {
    let t = DispatchSource.makeTimerSource(queue: .main)
    t.schedule(deadline: .now() + 0.25, repeating: 0.25)
    t.setEventHandler { [weak self] in self?.tickLevels() }
    lock.lock()
    if closed { lock.unlock(); return }
    timer = t
    lock.unlock()
    t.resume()
  }

  private func tickLevels() {
    lock.lock()
    let list = speakers
    lock.unlock()
    var levels: [String: Double] = [:]
    for (pk, sp) in list {
      let l = sp.takeLevel()
      if l > 0.001 { levels[pk] = Double(l) }
    }
    if levels.isEmpty && lastLevelsEmpty { return }
    lastLevelsEmpty = levels.isEmpty
    send("onLevels", ["levels": levels])
  }
}

private func isHex64(_ s: String) -> Bool {
  s.utf8.count == 64 && s.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) }
}

/// 話す人 1 人（鳴らす部品・聞いている処理・大きさ）
private final class Speaker {
  let player = AVAudioPlayerNode()
  var task: Task<Void, Never>?
  var playing = false
  private let lock = NSLock()
  private var level: Float = 0
  private var inFlight = 0
  private var cancels: [() -> Void] = []
  private var stopped = false

  func hold(_ cancel: @escaping () -> Void) {
    lock.lock()
    if stopped { lock.unlock(); cancel(); return }
    cancels.append(cancel)
    if cancels.count > 12 { cancels.removeFirst(cancels.count - 12) }
    lock.unlock()
  }

  func addLevel(_ l: Float) {
    lock.lock(); level = max(level, l); lock.unlock()
  }

  func takeLevel() -> Float {
    lock.lock(); defer { lock.unlock() }
    let l = level
    level = 0
    return l
  }

  func queued() -> Int {
    lock.lock(); defer { lock.unlock() }
    return inFlight
  }

  func enqueue() -> Int {
    lock.lock(); defer { lock.unlock() }
    inFlight += 1
    return inFlight
  }

  func dequeue() {
    lock.lock(); inFlight = max(0, inFlight - 1); lock.unlock()
  }

  func stop(_ engine: AVAudioEngine) {
    lock.lock()
    stopped = true
    let cs = cancels
    cancels.removeAll()
    lock.unlock()
    task?.cancel()
    cs.forEach { $0() }
    player.stop()
    engine.detach(player)
  }
}
