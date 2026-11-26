// 音声ルームの声（MoQ）の窓口（Android）。JavaScript の src/nostr/audioRooms/moqTransport.ts から使う。
// 1 度に入れる部屋は 1 つ。知らせ（onLevels・onStatus・onClosed）には session の番号を付け、
// JavaScript の側は自分の番号のものだけを読む（出てすぐ入り直したとき、前の部屋の知らせを混ぜない）。
package expo.modules.moqaudio

import android.Manifest
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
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

    // マイクを入れる・切る（話す人の札でつないだ部屋だけ。押すまでマイクは使わない）
    AsyncFunction("setMic") Coroutine { session: Int, on: Boolean ->
      val current = synchronized(lock) { room }
      if (current == null || current.session != session) {
        if (on) throw CodedException("ERR_MIC_UNAVAILABLE", "Microphone unavailable", null)
        return@Coroutine
      }
      if (on && !askMicPermission()) throw CodedException("ERR_MIC_DENIED", "Microphone permission denied", null)
      try {
        current.setMic(on)
      } catch (e: Throwable) {
        throw CodedException("ERR_MIC_UNAVAILABLE", "Microphone unavailable", null)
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

  /** マイクの許可を確かめ、まだなら聞く */
  private suspend fun askMicPermission(): Boolean {
    val pm = appContext.permissions ?: return false
    if (pm.hasGrantedPermissions(Manifest.permission.RECORD_AUDIO)) return true
    return suspendCancellableCoroutine { cont ->
      pm.askForPermissions(
        { result -> if (cont.isActive) cont.resume(result[Manifest.permission.RECORD_AUDIO]?.status == PermissionsStatus.GRANTED) },
        Manifest.permission.RECORD_AUDIO,
      )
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
