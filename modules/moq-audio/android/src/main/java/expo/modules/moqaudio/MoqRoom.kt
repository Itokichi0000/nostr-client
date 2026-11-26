// 1 つの部屋の声を聞く（Android）。作りは iPhone（ios/MoqRoom.swift）・Web 版（moqTransport.web.ts）と同じ：
//  - 声のサーバーに <streaming>/<名前空間>?jwt=<札> でつなぐ（QUIC。Nests は WebSocket を受けないので試さない）
//  - サーバーが知らせる名前（話す人の公開鍵）ごとに、目録を読んで Opus を音に戻し、鳴らす
//  - 声の大きさ（RMS）を 0.25 秒ごとに JavaScript へ知らせる（「話している」の判断は JavaScript の側）
// moq-ffi は端末のスピーカーを使わないので、鳴らすのは AudioTrack（話す人ごとに 1 つ）。
package expo.modules.moqaudio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import uniffi.moq.MoqAnnounceConfig
import uniffi.moq.MoqAnnounceConsumer
import uniffi.moq.MoqAudioDecoderOutput
import uniffi.moq.MoqAudioSampleFormat
import uniffi.moq.MoqClient
import uniffi.moq.MoqConnectionStatus
import uniffi.moq.MoqSession

/** 同時に聞く声の上限（Web 版の MAX_WATCHED と同じ） */
private const val MAX_SPEAKERS = 30
private const val SAMPLE_RATE = 48_000
private val HEX64 = Regex("^[0-9a-f]{64}$")

class MoqRoom(
  private val identity: String,
  val session: Int,
  private val emit: (String, Map<String, Any?>) -> Unit,
) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val lock = Any()
  @Volatile private var closed = false
  private var client: MoqClient? = null
  private var moq: MoqSession? = null
  private var announce: MoqAnnounceConsumer? = null
  private val speakers = HashMap<String, Speaker>()
  private var lastLevelsEmpty = true

  suspend fun connect(url: String) {
    val c = MoqClient()
    runCatching { c.setWebsocketEnabled(false) }
    synchronized(lock) {
      if (closed) {
        c.cancel()
        return
      }
      client = c
    }
    val s = c.connect(url)
    synchronized(lock) {
      if (closed) {
        s.shutdown()
        return
      }
      moq = s
    }
    val ann = s.consume().announced(MoqAnnounceConfig())
    synchronized(lock) { announce = ann }

    scope.launch { followAnnounced(s, ann) }
    scope.launch { followStatus(s) }
    scope.launch { waitClosed(s) }
    scope.launch { tickLevels() }
  }

  fun close() {
    val all: List<Speaker>
    val ann: MoqAnnounceConsumer?
    val s: MoqSession?
    val c: MoqClient?
    synchronized(lock) {
      if (closed) return
      closed = true
      all = speakers.values.toList()
      speakers.clear()
      ann = announce
      s = moq
      c = client
    }
    scope.cancel()
    runCatching { ann?.cancel() }
    all.forEach { it.stop() }
    runCatching { s?.shutdown() }
    runCatching { c?.cancel() }
  }

  private fun send(name: String, body: Map<String, Any?>) {
    if (closed) return
    emit(name, body + ("session" to session))
  }

  // ── つながり

  private suspend fun followStatus(s: MoqSession) {
    while (scope.isActive) {
      val st = try {
        s.status()
      } catch (e: Throwable) {
        return
      }
      send("onStatus", mapOf("status" to if (st == MoqConnectionStatus.CONNECTED) "connected" else "disconnected"))
    }
  }

  private suspend fun waitClosed(s: MoqSession) {
    var reason = "closed"
    try {
      s.closed()
    } catch (e: CancellationException) {
      return
    } catch (e: Throwable) {
      reason = e.message ?: e.toString()
    }
    if (!closed) send("onClosed", mapOf("reason" to reason))
  }

  // ── 話す人

  private suspend fun followAnnounced(s: MoqSession, ann: MoqAnnounceConsumer) {
    while (scope.isActive) {
      val u = try {
        ann.next()
      } catch (e: Throwable) {
        return
      } ?: return
      val path = u.prefix()
      if (u.active()) addSpeaker(s, path) else removeSpeaker(path)
    }
  }

  private fun addSpeaker(s: MoqSession, path: String) {
    if (!HEX64.matches(path) || path == identity) return
    val sp = synchronized(lock) {
      if (closed || speakers.containsKey(path) || speakers.size >= MAX_SPEAKERS) return
      Speaker().also { speakers[path] = it }
    }
    sp.job = scope.launch { listen(s, path, sp) }
  }

  private fun removeSpeaker(path: String) {
    val sp = synchronized(lock) { speakers.remove(path) }
    sp?.stop()
  }

  /** 1 人の声を聞き続ける。途中で切れたら（遅れすぎ・放送のやり直し）、間をあけて読み直す */
  private suspend fun listen(s: MoqSession, path: String, sp: Speaker) {
    var wait = 500L
    while (scope.isActive && !sp.stopped) {
      try {
        val ann = s.consume().announcedBroadcast(path)
        sp.hold { ann.cancel() }
        val bc = ann.available()
        val cat = bc.subscribeCatalog()
        sp.hold { cat.cancel() }
        val catalog = cat.next()
        val entry = catalog?.audio?.entries?.let { list -> list.firstOrNull { it.value.codec == "opus" } ?: list.firstOrNull() }
        if (entry == null) {
          delay(1000)
          continue
        }
        val output = MoqAudioDecoderOutput(MoqAudioSampleFormat.F32, SAMPLE_RATE.toUInt(), 1u, 300_000uL)
        val consumer = bc.decodeAudio(entry.key, entry.value, output)
        sp.hold { consumer.cancel() }
        wait = 500L
        while (true) {
          val frame = consumer.next() ?: break
          sp.play(frame.data)
        }
      } catch (e: CancellationException) {
        return
      } catch (e: Throwable) {
        // 遅れすぎ（too far behind）・放送のやり直しなど。読み直す
      }
      delay(wait)
      wait = min(wait * 2, 8000L)
    }
  }

  // ── 声の大きさ

  private suspend fun tickLevels() {
    while (scope.isActive) {
      delay(250)
      val list = synchronized(lock) { speakers.toMap() }
      val levels = HashMap<String, Double>()
      for ((pk, sp) in list) {
        val l = sp.takeLevel()
        if (l > 0.001f) levels[pk] = l.toDouble()
      }
      if (levels.isEmpty() && lastLevelsEmpty) continue
      lastLevelsEmpty = levels.isEmpty()
      send("onLevels", mapOf("levels" to levels))
    }
  }
}

/** 話す人 1 人（鳴らす部品・聞いている処理・大きさ） */
private class Speaker {
  var job: Job? = null
  @Volatile var stopped = false
  private val lock = Any()
  private var level = 0f
  private val cancels = ArrayList<() -> Unit>()
  private var floats = FloatArray(960)
  private var playing = false

  // 0.2 秒ぶんの入れもの。満ちたら書けなかった分を捨て、遅れが積もらないようにする（WRITE_NON_BLOCKING）
  private val track: AudioTrack = run {
    val min = AudioTrack.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT)
    AudioTrack.Builder()
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_MEDIA)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build(),
      )
      .setAudioFormat(
        AudioFormat.Builder()
          .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
          .setSampleRate(SAMPLE_RATE)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .build(),
      )
      .setBufferSizeInBytes(max(min, SAMPLE_RATE * 4 / 5))
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
  }

  fun hold(cancel: () -> Unit) {
    synchronized(lock) {
      if (stopped) {
        runCatching(cancel)
        return
      }
      cancels.add(cancel)
      while (cancels.size > 12) cancels.removeAt(0)
    }
  }

  fun play(data: ByteArray) {
    if (stopped) return
    val n = data.size / 4
    if (n == 0) return
    if (floats.size < n) floats = FloatArray(n)
    ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(floats, 0, n)
    var sum = 0f
    for (i in 0 until n) sum += floats[i] * floats[i]
    val l = sqrt(sum / n)
    synchronized(lock) { level = max(level, l) }
    track.write(floats, 0, n, AudioTrack.WRITE_NON_BLOCKING)
    if (!playing) {
      playing = true
      track.play()
    }
  }

  fun takeLevel(): Float = synchronized(lock) {
    val l = level
    level = 0f
    l
  }

  fun stop() {
    val cs = synchronized(lock) {
      if (stopped) return
      stopped = true
      val c = cancels.toList()
      cancels.clear()
      c
    }
    job?.cancel()
    cs.forEach { runCatching(it) }
    runCatching { track.stop() }
    track.release()
  }
}
