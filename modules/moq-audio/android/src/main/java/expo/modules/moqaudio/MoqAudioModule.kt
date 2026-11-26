// 音声ルームの声（MoQ）の窓口（Android）。JavaScript の src/nostr/audioRooms/moqTransport.ts から使う。
// 1 度に入れる部屋は 1 つ。知らせ（onLevels・onStatus・onClosed）には session の番号を付け、
// JavaScript の側は自分の番号のものだけを読む（出てすぐ入り直したとき、前の部屋の知らせを混ぜない）。
package expo.modules.moqaudio

import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class MoqAudioModule : Module() {
  private var room: MoqRoom? = null
  private val lock = Any()

  override fun definition() = ModuleDefinition {
    Name("MoqAudio")

    Events("onLevels", "onStatus", "onClosed")

    // 声のサーバーにつなぎ、部屋の声を聞きはじめる（つながったら返る）
    AsyncFunction("connect") Coroutine { url: String, identity: String, session: Int ->
      val next = MoqRoom(identity, session) { name, body -> sendEvent(name, body) }
      swap(next)?.close()
      try {
        next.connect(url)
      } catch (e: Throwable) {
        if (take(next)) next.close()
        throw e
      }
    }

    // 部屋を出る（つなぎかけでも止める）
    Function("disconnect") { session: Int ->
      val current = synchronized(lock) {
        val r = room
        if (r?.session == session) room = null
        r
      }
      if (current?.session == session) current.close()
    }

    OnDestroy {
      swap(null)?.close()
    }
  }

  private fun swap(next: MoqRoom?): MoqRoom? = synchronized(lock) {
    val prev = room
    room = next
    prev
  }

  /** いまの部屋が r なら外す（外したら true） */
  private fun take(r: MoqRoom): Boolean = synchronized(lock) {
    if (room !== r) return false
    room = null
    true
  }
}
