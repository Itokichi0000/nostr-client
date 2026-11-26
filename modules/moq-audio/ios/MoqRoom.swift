// 1 つの部屋の声を聞く（iPhone）。作りは Web 版（src/nostr/audioRooms/moqTransport.web.ts）と同じ：
//  - 声のサーバーに <streaming>/<名前空間>?jwt=<札> でつなぐ（QUIC。Nests は WebSocket を受けないので試さない）
//  - サーバーが知らせる名前（話す人の公開鍵）ごとに、目録（catalog.json）を読んで Opus を音に戻し、鳴らす
//  - 声の大きさ（RMS）を 0.25 秒ごとに JavaScript へ知らせる（「話している」の判断は JavaScript の側）
// moq-ffi は端末のマイク・スピーカーを使わないので、鳴らすのは AVAudioEngine（話す人ごとに AVAudioPlayerNode）。
// 話す（setMic(true)）：自分の公開鍵の名前で放送を作り、マイク（AVAudioEngine の inputNode）の声を 48kHz・1ch に直して
// moq-ffi の Opus のエンコーダに渡す（Web 版の @moq/publish と同じ 20ms の Opus）。マイクを入れているあいだだけ、
// 音の扱いを .playAndRecord・.voiceChat（こだまを消す）にする。切ったら .playback に戻す
import AVFoundation
import Foundation

/// 同時に聞く声の上限（Web 版の MAX_WATCHED と同じ）
private let maxSpeakers = 30
/// 鳴らす前にためる数（20ms × 3）。少しためて、届く間のゆらぎで途切れないようにする
private let startAfter = 3
/// たまりすぎたら捨てる数（20ms × 15 = 0.3 秒）。遅れが積もらないようにする
private let dropAbove = 15
private let sampleRate = 48_000.0
/** 自分の声の Opus の速さ（話し声には 32kbps で足りる） */
private let micBitrate: UInt32 = 32_000

enum MoqMicError: Error {
  /** マイクを使う許可がない */
  case denied
  /** マイクを使えなかった（ほかのアプリが使っている・端末にマイクがない など） */
  case unavailable
}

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

  // 自分の声（マイクを入れているあいだだけ）
  private var micOn = false
  private var broadcast: MoqBroadcastProducer?
  private var producer: MoqAudioProducer?
  private var micLevel: Float = 0
  private var samplesSent: UInt64 = 0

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
    let hadMic = micOn
    micOn = false
    let prod = producer, bc = broadcast
    producer = nil
    broadcast = nil
    lock.unlock()

    if hadMic { engine.inputNode.removeTap(onBus: 0) }
    try? prod?.finish()
    try? bc?.finish()
    t?.cancel()
    ts.forEach { $0.cancel() }
    ann?.cancel()
    all.forEach { $0.stop(engine) }
    s?.shutdown()
    c?.cancel()
    engine.stop()
    if hadMic { try? engine.inputNode.setVoiceProcessingEnabled(false) }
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


  // MARK: - 自分の声

  /// マイクを入れる・切る。入れるときは、自分の公開鍵の名前で放送を作って声を送りはじめる
  func setMic(_ on: Bool) async throws {
    if on { try await startMic() } else { stopMic() }
  }

  private func startMic() async throws {
    guard await Self.askMicPermission() else { throw MoqMicError.denied }
    lock.lock()
    if closed || micOn { lock.unlock(); return }
    guard let s = moq else { lock.unlock(); throw MoqMicError.unavailable }
    lock.unlock()

    // 放送：名前は自分の公開鍵（Web 版の Moq.Path.from(identity) と同じ）。目録に Opus の音の道を載せてから知らせる
    let bc = try s.publish().createBroadcast(path: identity)
    let prod: MoqAudioProducer
    do {
      prod = try bc.encodeAudio(
        name: "audio/data",
        input: MoqAudioEncoderInput(format: .f32, sampleRate: UInt32(sampleRate), channels: 1),
        output: MoqAudioEncoderOutput(codec: .opus(), sampleRate: UInt32(sampleRate), channels: 1, bitrate: micBitrate),
        bandwidth: nil
      )
      try bc.announce(route: MoqRoute())
    } catch {
      try? bc.finish()
      throw error
    }

    do {
      try configureForMic(true)
      let input = engine.inputNode
      let inFormat = input.outputFormat(forBus: 0)
      guard inFormat.sampleRate > 0, inFormat.channelCount > 0, let conv = AVAudioConverter(from: inFormat, to: format) else {
        throw MoqMicError.unavailable
      }
      lock.lock()
      if closed { lock.unlock(); throw MoqMicError.unavailable }
      producer = prod
      broadcast = bc
      samplesSent = 0
      micOn = true
      lock.unlock()
      input.installTap(onBus: 0, bufferSize: 1024, format: inFormat) { [weak self] buf, _ in
        self?.capture(buf, conv)
      }
      try restartEngine()
    } catch {
      lock.lock()
      let was = micOn
      micOn = false
      producer = nil
      broadcast = nil
      lock.unlock()
      if was { engine.inputNode.removeTap(onBus: 0) }
      try? prod.finish()
      try? bc.finish()
      try? configureForMic(false)
      try? restartEngine()
      throw (error as? MoqMicError) ?? MoqMicError.unavailable
    }
  }

  private func stopMic() {
    lock.lock()
    guard micOn else { lock.unlock(); return }
    micOn = false
    let prod = producer, bc = broadcast
    producer = nil
    broadcast = nil
    micLevel = 0
    lock.unlock()

    engine.inputNode.removeTap(onBus: 0)
    // finish で、聞いている人の側には「話し終えた」として届く（落としただけだと失敗に見える）
    try? prod?.finish()
    try? bc?.finish()
    try? configureForMic(false)
    try? restartEngine()
  }

  /// 音の扱いを切り替える。マイクのあいだは .playAndRecord・.voiceChat（端末のこだま消し）、ふだんは .playback
  private func configureForMic(_ on: Bool) throws {
    engine.stop()
    let audio = AVAudioSession.sharedInstance()
    if on {
      var opts: AVAudioSession.CategoryOptions = [.defaultToSpeaker]
      if #available(iOS 26.0, *) { opts.insert(.allowBluetoothHFP) } else { opts.insert(.allowBluetooth) }
      try audio.setCategory(.playAndRecord, mode: .voiceChat, options: opts)
      try audio.setActive(true)
      try engine.inputNode.setVoiceProcessingEnabled(true)
    } else {
      try? engine.inputNode.setVoiceProcessingEnabled(false)
      try audio.setCategory(.playback, mode: .spokenAudio)
      try audio.setActive(true)
    }
  }

  /// エンジンを動かし直す。止めたあいだにたまった音は捨て（stop で数も戻る）、次に届いた分からまた鳴らす
  private func restartEngine() throws {
    lock.lock()
    let list = Array(speakers.values)
    lock.unlock()
    for sp in list {
      sp.player.stop()
      sp.playing = false
    }
    engine.prepare()
    try engine.start()
  }

  /// マイクの声（音の処理のスレッドで呼ばれる）を 48kHz・1ch に直して送る
  private func capture(_ buf: AVAudioPCMBuffer, _ conv: AVAudioConverter) {
    let ratio = sampleRate / buf.format.sampleRate
    let cap = AVAudioFrameCount(Double(buf.frameLength) * ratio) + 64
    guard buf.frameLength > 0, let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: cap) else { return }
    var fed = false
    var err: NSError?
    conv.convert(to: out, error: &err) { _, status in
      if fed {
        status.pointee = .noDataNow
        return nil
      }
      fed = true
      status.pointee = .haveData
      return buf
    }
    let n = Int(out.frameLength)
    guard err == nil, n > 0, let p = out.floatChannelData?[0] else { return }
    var sum: Float = 0
    for i in 0..<n { sum += p[i] * p[i] }
    let level = (sum / Float(n)).squareRoot()
    let data = Data(bytes: p, count: n * MemoryLayout<Float>.size)

    lock.lock()
    guard micOn, let prod = producer else { lock.unlock(); return }
    let ts = samplesSent * 1_000_000 / UInt64(sampleRate)
    samplesSent += UInt64(n)
    micLevel = max(micLevel, level)
    lock.unlock()
    try? prod.write(frame: MoqAudioFrame(timestampUs: ts, data: data))
  }

  private static func askMicPermission() async -> Bool {
    if #available(iOS 17.0, *) {
      return await AVAudioApplication.requestRecordPermission()
    }
    return await withCheckedContinuation { c in
      AVAudioSession.sharedInstance().requestRecordPermission { c.resume(returning: $0) }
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
    // 自分の声の大きさも知らせる（「話している」の印を自分にも付ける。Web 版と同じ）
    let mine: Float? = micOn ? micLevel : nil
    micLevel = 0
    lock.unlock()
    var levels: [String: Double] = [:]
    if let m = mine, m > 0.001 { levels[identity] = Double(m) }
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
