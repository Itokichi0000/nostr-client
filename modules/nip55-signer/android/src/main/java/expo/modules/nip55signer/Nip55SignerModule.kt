// NIP-55（Android の署名アプリ）の窓口。Amber などの署名アプリに、署名・暗号化・復号を頼む。
// 暗号・署名はここでもアプリの JavaScript でもせず、署名アプリが返したものを JavaScript に渡すだけ
// （返ってきた署名は src/nostr/nip55.ts が、頼んだイベントに合っているかを確かめる）。
//
// - listSigners：nostrsigner: を受け取るアプリの一覧（パッケージ名と名前）
// - request：Intent で頼む（署名アプリの画面が前に出る）。結果は onActivityResult で受け取る
// - query：ContentResolver で頼む（本人が署名アプリで「いつも許可」にしていれば、画面を出さずに返る）
//   null は「この方法では答えられない（許可していない・知らない種類）」、rejected は「本人がいつも断ると決めた」
package expo.modules.nip55signer

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class Nip55SignerModule : Module() {
  /** 返事を待っている Intent（requestCode → JavaScript の約束）。触るのはメインのスレッドだけ */
  private val pending = HashMap<Int, Promise>()
  private var nextCode = FIRST_CODE

  override fun definition() = ModuleDefinition {
    Name("Nip55Signer")

    Function("listSigners") {
      val ctx = appContext.reactContext ?: return@Function emptyList<Map<String, String>>()
      val pm = ctx.packageManager
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse("nostrsigner:"))
      val infos = if (Build.VERSION.SDK_INT >= 33) {
        pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0L))
      } else {
        @Suppress("DEPRECATION")
        pm.queryIntentActivities(intent, 0)
      }
      infos
        .map { mapOf("packageName" to it.activityInfo.packageName, "label" to it.loadLabel(pm).toString()) }
        .distinctBy { it["packageName"] }
    }

    AsyncFunction("request") { type: String, content: String, extras: Map<String, String>, packageName: String?, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("E_NO_ACTIVITY", "No foreground activity", null)
        return@AsyncFunction
      }
      // NIP-55 の例と同じく、中身はそのまま付ける（Uri.parse は文字列をそのまま持ち、署名アプリは toString で読む）
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse("nostrsigner:$content"))
      if (!packageName.isNullOrEmpty()) intent.setPackage(packageName)
      intent.putExtra("type", type)
      for ((key, value) in extras) intent.putExtra(key, value)
      intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      val code = nextCode
      nextCode = if (nextCode >= LAST_CODE) FIRST_CODE else nextCode + 1
      pending.remove(code)?.reject("E_REPLACED", "Request replaced", null)
      pending[code] = promise
      try {
        activity.startActivityForResult(intent, code)
      } catch (e: ActivityNotFoundException) {
        pending.remove(code)
        promise.reject("E_NO_SIGNER", "No signer application", e)
      }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, payload ->
      val promise = pending.remove(payload.requestCode) ?: return@OnActivityResult
      val data = payload.data
      val rejected = data?.getBooleanExtra("rejected", false) ?: false
      if (payload.resultCode != Activity.RESULT_OK) {
        promise.resolve(mapOf("ok" to false, "rejected" to rejected))
        return@OnActivityResult
      }
      promise.resolve(
        mapOf(
          "ok" to true,
          "rejected" to rejected,
          "result" to data?.getStringExtra("result"),
          "signature" to data?.getStringExtra("signature"),
          "event" to data?.getStringExtra("event"),
          "package" to data?.getStringExtra("package"),
          "id" to data?.getStringExtra("id"),
        ),
      )
    }

    AsyncFunction("query") { packageName: String, method: String, args: List<String> ->
      val ctx = appContext.reactContext ?: return@AsyncFunction null
      if (!PACKAGE.matches(packageName) || !METHOD.matches(method)) return@AsyncFunction null
      val uri = Uri.parse("content://$packageName.$method")
      val cursor = try {
        ctx.contentResolver.query(uri, args.toTypedArray(), null, null, null)
      } catch (e: Exception) {
        null
      } ?: return@AsyncFunction null
      cursor.use { c ->
        if (c.getColumnIndex("rejected") >= 0) return@AsyncFunction mapOf("rejected" to true)
        if (!c.moveToFirst()) return@AsyncFunction null
        val resultAt = c.getColumnIndex("result")
        val eventAt = c.getColumnIndex("event")
        mapOf(
          "rejected" to false,
          "result" to (if (resultAt >= 0) c.getString(resultAt) else null),
          "event" to (if (eventAt >= 0) c.getString(eventAt) else null),
        )
      }
    }
  }

  companion object {
    private const val FIRST_CODE = 0x5500
    private const val LAST_CODE = 0x55FF
    private val PACKAGE = Regex("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+$")
    private val METHOD = Regex("^[A-Z0-9_]{1,40}$")
  }
}
