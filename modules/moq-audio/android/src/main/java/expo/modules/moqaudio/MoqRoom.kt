// 1 つの部屋の声を聞く（Android）。作りは iPhone（ios/MoqRoom.swift）・Web 版（moqTransport.web.ts）と同じ：
//  - 声のサーバーに <streaming>/<名前空間>?jwt=<札> でつなぐ（QUIC。Nests は WebSocket を受けないので試さない）
//  - サーバーが知らせる名前（話す人の公開鍵）ごとに、目録を読んで Opus を音に戻し、鳴らす
//  - 声の大きさ（RMS）を 0.25 秒ごとに JavaScript へ知らせる（「話している」の判断は JavaScript の側）
// moq-ffi は端末のスピーカーを使わないので、鳴らすのは AudioTrack（話す人ごとに 1 つ）。
// 話す（setMic(true)）：自分の公開鍵の名前で放送を作り、マイク（AudioRecord、VOICE_COMMUNICATION＝端末のこだま消し）の
// 48kHz・1ch の声を moq-ffi の Opus のエンコーダに渡す（Web 版の @moq/publish と同じ 20ms の Opus）。
package expo.modules.moqaudio

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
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
import uniffi.moq.MoqAudioCodec
import uniffi.moq.MoqAudioDecoderOutput
import uniffi.moq.MoqAudioEncoderInput
import uniffi.moq.MoqAudioEncoderOutput
import uniffi.moq.MoqAudioFrame
import uniffi.moq.MoqAudioProducer
import uniffi.moq.MoqBroadcastProducer
import uniffi.moq.MoqRoute
import uniffi.moq.MoqAudioSampleFormat
import uniffi.moq.MoqClient
import uniffi.moq.MoqConnectionStatus
import uniffi.moq.MoqOriginConfig
import uniffi.moq.MoqOriginProducer
import uniffi.moq.MoqSession

/** 同時に聞く声の上限（Web 版の MAX_WATCHED と同じ） */
private const val MAX_SPEAKERS = 30
private const val SAMPLE_RATE = 48_000
private val HEX64 = Regex("^[0-9a-f]{64}$")
/** 自分の声の Opus の速さ（話し声には 32kbps で足りる） */
private const val MIC_BITRATE = 32_000
/** 1 回に読むマイクの声（20ms） */
private const val MIC_CHUNK = 960

/** マイクを使えなかった（ほかのアプリが使っている・端末にマイクがない など） */
class MoqMicUnavailable : Exception("Microphone unavailable")

class MoqRoom(
  private val identity: String,
  val session: Int,
  private val emit: (String, Map<String, Any?>) -> Unit,
) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val lock = Any()
  @Volatile private var closed = false
  private var client: MoqClient? = null
  /** 自分の声を出す先（つなぐ前に渡しておく。0.4.27 は、自動で作られる側に置いた放送を声のサーバーへ知らせなかった） */
  private val publishOrigin = MoqOriginProducer(MoqOriginConfig())
  private val consumeOrigin = MoqOriginProducer(MoqOriginConfig())
  private var moq: MoqSession? = null
  private var announce: MoqAnnounceConsumer? = null
  private val speakers = HashMap<String, Speaker>()
  private var lastLevelsEmpty = true

  // 自分の声（マイクを入れているあいだだけ）
  private var mic: Mic? = null
  @Volatile private var micLevel = 0f

  suspend fun connect(url: String) {
    val c = MoqClient()
    runCatching { c.setWebsocketEnabled(false) }
    c.setPublish(publishOrigin)
    c.setConsume(consumeOrigin)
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
    stopMic()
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


  // ── 自分の声

  /** マイクを入れる・切る（許可は窓口の側で確かめてから呼ぶ）。入れるときは、自分の公開鍵の名前で放送を作って声を送りはじめる */
  fun setMic(on: Boolean) {
    if (on) startMic() else stopMic()
  }

  @SuppressLint("MissingPermission")
  private fun startMic() {
    synchronized(lock) {
      if (closed || mic != null) return
      if (moq == null) throw MoqMicUnavailable()
    }
    // 放送：名前は自分の公開鍵（Web 版の Moq.Path.from(identity) と同じ）。目録に Opus の音の道を載せてから知らせる
    val bc = publishOrigin.createBroadcast(identity)
    val prod = try {
      bc.encodeAudio(
        "audio/data",
        MoqAudioEncoderInput(MoqAudioSampleFormat.F32, SAMPLE_RATE.toUInt(), 1u),
        MoqAudioEncoderOutput(MoqAudioCodec.opus(), SAMPLE_RATE.toUInt(), 1u, MIC_BITRATE.toUInt()),
        null,
      ).also { bc.announce(MoqRoute()) }
    } catch (e: Throwable) {
      runCatching { bc.finish() }
      throw e
    }

    val min = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_FLOAT)
    val rec = try {
      AudioRecord(
        MediaRecorder.AudioSource.VOICE_COMMUNICATION,
        SAMPLE_RATE,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_FLOAT,
        max(min, SAMPLE_RATE * 4 / 5),
      )
    } catch (e: Throwable) {
      null
    }
    if (rec == null || rec.state != AudioRecord.STATE_INITIALIZED) {
      rec?.release()
      runCatching { prod.finish() }
      runCatching { bc.finish() }
      throw MoqMicUnavailable()
    }
    // VOICE_COMMUNICATION が多くの端末でこだま消し・雑音消しを入れる。入らない端末のために明示しておく
    val aec = if (AcousticEchoCanceler.isAvailable()) runCatching { AcousticEchoCanceler.create(rec.audioSessionId)?.apply { enabled = true } }.getOrNull() else null
    val ns = if (NoiseSuppressor.isAvailable()) runCatching { NoiseSuppressor.create(rec.audioSessionId)?.apply { enabled = true } }.getOrNull() else null

    val m = Mic(bc, prod, rec, aec, ns)
    synchronized(lock) {
      if (closed) {
        m.release()
        return
      }
      mic = m
    }
    try {
      rec.startRecording()
    } catch (e: Throwable) {
      synchronized(lock) { if (mic === m) mic = null }
      m.release()
      throw MoqMicUnavailable()
    }
    m.job = scope.launch { capture(m) }
  }

  private fun stopMic() {
    val m = synchronized(lock) { mic.also { mic = null } } ?: return
    micLevel = 0f
    m.release()
  }

  /** マイクの声を 20ms ずつ読んで送る */
  private fun capture(m: Mic) {
    val buf = FloatArray(MIC_CHUNK)
    val bytes = ByteBuffer.allocate(MIC_CHUNK * 4).order(ByteOrder.LITTLE_ENDIAN)
    var sent = 0L
    while (!m.stopped) {
      val n = try {
        m.record.read(buf, 0, MIC_CHUNK, AudioRecord.READ_BLOCKING)
      } catch (e: Throwable) {
        return
      }
      if (n <= 0) {
        if (m.stopped) return
        continue
      }
      var sum = 0f
      for (i in 0 until n) sum += buf[i] * buf[i]
      micLevel = max(micLevel, sqrt(sum / n))
      bytes.clear()
      bytes.asFloatBuffer().put(buf, 0, n)
      val data = ByteArray(n * 4)
      bytes.get(data, 0, n * 4)
      val ts = sent * 1_000_000L / SAMPLE_RATE
      sent += n
      runCatching { m.producer.write(MoqAudioFrame(ts.toULong(), data)) }
    }
  }

  // ── 声の大きさ

  private suspend fun tickLevels() {
    while (scope.isActive) {
      delay(250)
      val list = synchronized(lock) { speakers.toMap() }
      val levels = HashMap<String, Double>()
      // 自分の声の大きさも知らせる（「話している」の印を自分にも付ける。Web 版と同じ）
      if (mic != null) {
        val m = micLevel
        micLevel = 0f
        if (m > 0.001f) levels[identity] = m.toDouble()
      }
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

/** 自分の声を送っているあいだのもの */
private class Mic(
  val broadcast: MoqBroadcastProducer,
  val producer: MoqAudioProducer,
  val record: AudioRecord,
  private val aec: AcousticEchoCanceler?,
  private val ns: NoiseSuppressor?,
) {
  var job: Job? = null
  @Volatile var stopped = false

  fun release() {
    if (stopped) return
    stopped = true
    // 先に録音を止めて、読んでいる処理（READ_BLOCKING）を抜けさせる
    runCatching { record.stop() }
    job?.cancel()
    // finish で、聞いている人の側には「話し終えた」として届く（落としただけだと失敗に見える）
    runCatching { producer.finish() }
    runCatching { broadcast.finish() }
    runCatching { aec?.release() }
    runCatching { ns?.release() }
    record.release()
  }
}
