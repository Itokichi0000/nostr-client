// 音声ルームの声（MoQ）の窓口（iPhone）。JavaScript の src/nostr/audioRooms/moqTransport.ts から使う。
// 1 度に入れる部屋は 1 つ。知らせ（onLevels・onStatus・onClosed）には session の番号を付け、
// JavaScript の側は自分の番号のものだけを読む（出てすぐ入り直したとき、前の部屋の知らせを混ぜない）。
import ExpoModulesCore

public class MoqAudioModule: Module {
  private var room: MoqRoom?
  private let lock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("MoqAudio")

    Events("onLevels", "onStatus", "onClosed")

    // 声のサーバーにつなぎ、部屋の声を聞きはじめる（つながったら返る）
    AsyncFunction("connect") { (url: String, identity: String, session: Int) async throws in
      let next = MoqRoom(identity: identity, session: session) { [weak self] name, body in
        self?.sendEvent(name, body)
      }
      self.swap(next)?.close()
      do {
        try await next.connect(url: url)
      } catch {
        if self.take(next) { next.close() }
        throw error
      }
    }

    // 部屋を出る（つなぎかけでも止める）
    Function("disconnect") { (session: Int) in
      self.lock.lock()
      let current = self.room
      if current?.session == session { self.room = nil }
      self.lock.unlock()
      if current?.session == session { current?.close() }
    }

    OnDestroy {
      self.swap(nil)?.close()
    }
  }

  private func swap(_ next: MoqRoom?) -> MoqRoom? {
    lock.lock()
    defer { lock.unlock() }
    let prev = room
    room = next
    return prev
  }

  /// いまの部屋が r なら外す（外したら true）
  private func take(_ r: MoqRoom) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard room === r else { return false }
    room = nil
    return true
  }
}
