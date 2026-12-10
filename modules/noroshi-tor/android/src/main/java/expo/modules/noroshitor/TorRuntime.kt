// Tor の本体（tor-android の TorService）と、今回の起動で敷いた道の状態。
// 取り決めは docs/notes/tor-native.md。
//
// - 道を敷くのは起動のいちばん初め（NoroshiTorPackage の onCreate。React Native の部品ができる前）だけ。途中で敷き直さない
// - 状態を変えるのは worker のスレッドだけ（知らせ・ServiceConnection・タイマーはみな worker に回す）。
//   ほかのスレッドは snap（作り直すだけの値）を読む
// - tor が失敗しても、アプリを落とさない（try で包む）。失敗したら道はつながらない場所に向いたまま（閉じたほうに倒す）
package expo.modules.noroshitor

import android.app.Activity
import android.app.AlarmManager
import android.app.Application
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.ServiceConnection
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import java.net.ProxySelector
import java.util.concurrent.CopyOnWriteArraySet
import org.torproject.jni.TorService

internal object TorRuntime {
  private const val TAG = "NoroshiTor"
  private const val PREFS = "noroshi_tor"
  private const val KEY_ENABLED = "enabled"

  const val PHASE_OFF = "off"
  const val PHASE_STARTING = "starting"
  const val PHASE_CONNECTED = "connected"
  const val PHASE_FAILED = "failed"

  private const val REASON_RESTART = "restart-required"
  private const val REASON_SPAWN = "spawn-failed"
  private const val REASON_EXITED = "exited"
  private const val REASON_BOOTSTRAP = "bootstrap-error"
  private const val REASON_TIMEOUT = "timeout"

  // TorService の定数の写し（TorService のクラスを読むと libtor.so を読み込むので、Tor を使わない起動では触らない）
  private const val ACTION_STATUS = "org.torproject.android.intent.action.STATUS"
  private const val ACTION_ERROR = "org.torproject.android.intent.action.ERROR"
  private const val EXTRA_STATUS = "org.torproject.android.intent.extra.STATUS"
  private const val STATUS_ON = "ON"
  private const val STATUS_OFF = "OFF"
  private const val STATUS_STARTING = "STARTING"
  private const val STATUS_STOPPING = "STOPPING"
  private const val TOR_SERVICE_CLASS = "org.torproject.jni.TorService"

  /** つながるまで待つ長さ。これを過ぎたら timeout（そのあと回路ができたら connected に戻す） */
  private const val START_TIMEOUT_MS = 180_000L
  private const val POLL_MS = 1_000L
  /** 開き直すとき、前の tor が止まりきるまで待つ長さ */
  private const val RESTART_WAIT_MS = 4_000L

  private val PROGRESS_RE = Regex("PROGRESS=(\\d{1,3})")

  data class Snap(val phase: String, val progress: Int, val reason: String?, val port: Int)

  /** 今回の起動で Tor の道を敷いたか（起動のいちばん初めに決まり、そのあと変わらない） */
  @Volatile
  var activeThisLaunch = false
    private set

  /** tor の状態（今回の起動で道を敷いたときだけ意味がある） */
  @Volatile
  var snap = Snap(PHASE_OFF, 0, null, 0)
    private set

  @Volatile
  private var app: Context? = null

  private val listeners = CopyOnWriteArraySet<() -> Unit>()

  // ここから下は worker のスレッドだけが触る
  private var worker: Handler? = null
  private var service: TorService? = null
  private var bound = false
  private var receiverRegistered = false
  /** 回路ができた（STATUS_ON を受け取った） */
  private var statusOn = false
  /** 今回 bind したサービスが STARTING を知らせたか（前のサービスの遅れた STOPPING を数えないため） */
  private var sawStarting = false
  /** こちらから止めている途中（開き直し）。そのあいだの OFF・STOPPING は失敗に数えない */
  private var stopping = false
  /** 今の起動の番号。古いタイマーを捨てるため */
  private var generation = 0

  // ---------- 外から呼ぶもの ----------

  fun context(fallback: Context?): Context? = app ?: fallback?.applicationContext

  fun addListener(fn: () -> Unit) {
    listeners.add(fn)
  }

  fun removeListener(fn: () -> Unit) {
    listeners.remove(fn)
  }

  fun isFlagOn(ctx: Context?): Boolean {
    if (ctx == null) return false
    return try {
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)
    } catch (_: Throwable) {
      false
    }
  }

  /** JS に返す NativeStatus（docs/notes/tor-native.md の形） */
  fun statusMap(ctx: Context?): Map<String, Any?> {
    val enabled = isFlagOn(ctx)
    val active = activeThisLaunch
    val s = snap
    val phase: String
    val progress: Int
    val reason: String?
    if (!active) {
      phase = if (enabled) PHASE_FAILED else PHASE_OFF
      progress = 0
      reason = if (enabled) REASON_RESTART else null
    } else {
      phase = s.phase
      progress = s.progress
      reason = s.reason
    }
    val connected = active && s.phase == PHASE_CONNECTED
    return mapOf(
      "enabled" to enabled,
      "phase" to phase,
      "progress" to progress,
      "reason" to reason,
      "routes" to mapOf(
        "websocket" to connected,
        "fetch" to connected,
        "images" to connected,
        "video" to connected
      ),
      "needsRestart" to (active && !enabled),
      "activeThisLaunch" to active
    )
  }

  /** 印を覚える。commit（すぐ書く）にする（このあとすぐ relaunch で開き直すことがあるため） */
  fun setEnabled(ctx: Context?, on: Boolean): Map<String, Any?> {
    if (ctx != null) {
      try {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, on).commit()
      } catch (e: Throwable) {
        Log.w(TAG, "cannot save flag: ${e.javaClass.simpleName}")
      }
    }
    // 今回の起動で道を敷いていて、tor が止まっていたら、もう一度動かす
    if (on && activeThisLaunch && snap.phase == PHASE_FAILED) {
      post { restartTor() }
    }
    notifyListeners()
    return statusMap(ctx)
  }

  /** NoroshiTorPackage の onCreate から（React Native の部品ができる前） */
  fun onApplicationCreate(application: Application) {
    try {
      app = application.applicationContext
      if (!isMainProcess(application)) return
      if (!isFlagOn(application)) return
      activate(application)
    } catch (e: Throwable) {
      Log.w(TAG, "onCreate failed: ${e.javaClass.simpleName}")
    }
  }

  /**
   * アプリを開き直す。いま前にある画面から、作り直した最初の画面を開き、すぐにこのプロセスを終える
   * （新しい画面は、前の画面が止まるのを待つあいだにこのプロセスが終わるので、新しいプロセスで開く）。
   * 念のため、1.5 秒後に起動の画面を開くアラームも置く（すでに開いていれば、前に出すだけ）
   */
  fun relaunch(ctx: Context?, activity: Activity?) {
    val appCtx = ctx?.applicationContext ?: activity?.applicationContext ?: return
    val launch: Intent = (
      try {
        appCtx.packageManager.getLaunchIntentForPackage(appCtx.packageName)
      } catch (_: Throwable) {
        null
      }
    ) ?: return
    val component: ComponentName = launch.component ?: return
    try {
      val backup = Intent(launch).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      val pi = PendingIntent.getActivity(
        appCtx,
        RELAUNCH_REQUEST,
        backup,
        PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      val alarms = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
      alarms?.set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + 1_500L, pi)
    } catch (e: Throwable) {
      Log.w(TAG, "relaunch alarm failed: ${e.javaClass.simpleName}")
    }
    Handler(Looper.getMainLooper()).post {
      try {
        val restart = Intent.makeRestartActivityTask(component)
        (activity ?: appCtx).startActivity(restart)
      } catch (e: Throwable) {
        Log.w(TAG, "relaunch start failed: ${e.javaClass.simpleName}")
      }
      // 待たずに終える（待つと、新しい画面がこのプロセスの中で開き、そのあとプロセスごと消えてしまう）
      Runtime.getRuntime().exit(0)
    }
  }

  private const val RELAUNCH_REQUEST = 0x7a4f

  // ---------- 道を敷く ----------

  private fun isMainProcess(application: Application): Boolean {
    if (Build.VERSION.SDK_INT < 28) return true
    return try {
      Application.getProcessName() == application.packageName
    } catch (_: Throwable) {
      true
    }
  }

  private fun activate(application: Application) {
    synchronized(this) {
      if (activeThisLaunch) return
      // 先に印を立てる（道の部品は、これを見てつながらない場所に向ける）
      activeThisLaunch = true
      snap = Snap(PHASE_STARTING, 0, null, 0)
    }
    try {
      ProxySelector.setDefault(TorProxySelector)
    } catch (e: Throwable) {
      Log.w(TAG, "setDefault failed: ${e.javaClass.simpleName}")
    }
    try {
      // React Native の fetch・WebSocket・画像（Fresco・expo-image）の OkHttp。
      // React Native のもとの作りと同じ設定（タイムアウトなし・Cookie の入れもの）に、道と DNS を足す。
      // HTTP のキャッシュは付けない（factory はだれから呼ばれたかわからず、同じフォルダのキャッシュを二重に開かないため）
      OkHttpClientProvider.setOkHttpClientFactory(
        OkHttpClientFactory {
          OkHttpClientProvider.createClientBuilder()
            .proxySelector(TorProxySelector)
            .dns(TorProxySelector.dns)
            .build()
        }
      )
    } catch (e: Throwable) {
      // ここが失敗しても、OkHttp は作るときに ProxySelector.getDefault() を読むので、道は Tor のまま
      Log.w(TAG, "OkHttp factory failed: ${e.javaClass.simpleName}")
    }
    val thread = HandlerThread("noroshi-tor")
    thread.start()
    val handler = Handler(thread.looper)
    synchronized(this) { worker = handler }
    handler.post { startTor() }
  }

  private fun post(block: () -> Unit) {
    val h = synchronized(this) { worker } ?: return
    h.post {
      try {
        block()
      } catch (e: Throwable) {
        Log.w(TAG, "worker failed: ${e.javaClass.simpleName}")
      }
    }
  }

  private fun postDelayed(ms: Long, block: () -> Unit) {
    val h = synchronized(this) { worker } ?: return
    h.postDelayed({
      try {
        block()
      } catch (e: Throwable) {
        Log.w(TAG, "worker failed: ${e.javaClass.simpleName}")
      }
    }, ms)
  }

  // ---------- tor（worker のスレッド） ----------

  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      val action = intent?.action ?: return
      when (action) {
        ACTION_STATUS -> {
          val status = intent.getStringExtra(EXTRA_STATUS) ?: return
          post { onTorStatus(status) }
        }
        ACTION_ERROR -> post { onTorError() }
      }
    }
  }

  private val connection = object : ServiceConnection {
    override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
      post {
        service = (binder as? TorService.LocalBinder)?.service
        tryConnected()
      }
    }

    override fun onServiceDisconnected(name: ComponentName?) {
      post { service = null }
    }
  }

  private fun startTor() {
    val ctx = app ?: return
    generation += 1
    val gen = generation
    statusOn = false
    sawStarting = false
    stopping = false
    service = null
    setSnap(Snap(PHASE_STARTING, 0, null, 0))

    // TorService のクラスを先に読み込む（libtor.so）。この端末の CPU の分がないなど、読めなければ bind しない
    // （bind すると、システムがメインのスレッドでクラスを読み、そこで失敗するとアプリが落ちる）
    try {
      Class.forName(TOR_SERVICE_CLASS, true, TorRuntime::class.java.classLoader)
    } catch (e: Throwable) {
      Log.w(TAG, "cannot load tor: ${e.javaClass.simpleName}")
      fail(REASON_SPAWN)
      return
    }

    if (!receiverRegistered) {
      try {
        val filter = IntentFilter().apply {
          addAction(ACTION_STATUS)
          addAction(ACTION_ERROR)
        }
        LocalBroadcastManager.getInstance(ctx).registerReceiver(receiver, filter)
        receiverRegistered = true
      } catch (e: Throwable) {
        Log.w(TAG, "cannot listen: ${e.javaClass.simpleName}")
        fail(REASON_SPAWN)
        return
      }
    }

    // startService でなく bind だけで動かす（bind している間、同じプロセスの中で動く。
    // バックグラウンドでの startService の制限にかからない）
    val ok = try {
      ctx.bindService(Intent(ctx, TorService::class.java), connection, Context.BIND_AUTO_CREATE)
    } catch (e: Throwable) {
      Log.w(TAG, "bind failed: ${e.javaClass.simpleName}")
      false
    }
    if (!ok) {
      try {
        ctx.unbindService(connection)
      } catch (_: Throwable) {
      }
      fail(REASON_SPAWN)
      return
    }
    bound = true
    postDelayed(POLL_MS) { poll(gen) }
    postDelayed(START_TIMEOUT_MS) {
      if (gen == generation && snap.phase == PHASE_STARTING) fail(REASON_TIMEOUT)
    }
  }

  private fun restartTor() {
    if (!activeThisLaunch || snap.phase != PHASE_FAILED) return
    val ctx = app ?: return
    generation += 1
    stopping = true
    statusOn = false
    service = null
    if (bound) {
      bound = false
      try {
        ctx.unbindService(connection)
      } catch (_: Throwable) {
      }
    }
    setSnap(Snap(PHASE_STARTING, 0, null, 0))
    // 前の tor が止まりきってから動かす（同じプロセスの中で 2 つの tor を同時に動かさない）
    postDelayed(RESTART_WAIT_MS) { startTor() }
  }

  private fun onTorStatus(status: String) {
    when (status) {
      STATUS_STARTING -> sawStarting = true
      STATUS_ON -> {
        statusOn = true
        tryConnected()
      }
      STATUS_STOPPING, STATUS_OFF -> {
        if (stopping || !sawStarting) return
        fail(REASON_EXITED)
      }
    }
  }

  private fun onTorError() {
    if (stopping) return
    val reached = statusOn || snap.progress > 0 || snap.phase == PHASE_CONNECTED
    fail(if (reached) REASON_BOOTSTRAP else REASON_SPAWN)
  }

  /** 回路ができて、SOCKS の番号がわかったら connected */
  private fun tryConnected() {
    if (stopping) return
    val s = snap
    // 止まったあとは戻さない。ただ、待ちきれずに timeout にしたあとで回路ができたら connected にする
    if (s.phase == PHASE_FAILED && s.reason != REASON_TIMEOUT) return
    if (s.phase == PHASE_CONNECTED) return
    if (!statusOn && s.progress < 100) return
    val port = try {
      service?.socksPort ?: -1
    } catch (_: Throwable) {
      -1
    }
    if (port !in 1..65535) return
    setSnap(Snap(PHASE_CONNECTED, 100, null, port))
  }

  /** 進み（status/bootstrap-phase の PROGRESS=n）を 1 秒ごとに読む */
  private fun poll(gen: Int) {
    if (gen != generation || snap.phase != PHASE_STARTING) return
    val s = service
    if (s != null && s.torControlConnection != null) {
      val info = try {
        s.getInfo("status/bootstrap-phase")
      } catch (_: Throwable) {
        null
      }
      val n = info?.let { PROGRESS_RE.find(it)?.groupValues?.get(1)?.toIntOrNull() }
      if (n != null) {
        val progress = n.coerceIn(0, 100)
        val cur = snap
        if (cur.phase == PHASE_STARTING && progress > cur.progress) {
          setSnap(cur.copy(progress = progress))
        }
      }
      tryConnected()
    }
    if (snap.phase == PHASE_STARTING) postDelayed(POLL_MS) { poll(gen) }
  }

  private fun fail(reason: String) {
    val cur = snap
    // すでに失敗していれば、最初のわけを残す（エラーのあとに来る STOPPING で上書きしない）
    if (cur.phase == PHASE_FAILED) return
    setSnap(Snap(PHASE_FAILED, cur.progress, reason, 0))
  }

  private fun setSnap(next: Snap) {
    if (next == snap) return
    snap = next
    notifyListeners()
  }

  private fun notifyListeners() {
    for (fn in listeners) {
      try {
        fn()
      } catch (_: Throwable) {
      }
    }
  }
}
