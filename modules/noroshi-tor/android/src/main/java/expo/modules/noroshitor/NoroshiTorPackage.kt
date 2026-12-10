// Expo が起動のいちばん初め（MainApplication.onCreate の中、React Native の部品ができる前）に呼ぶ口。
// expo-modules-autolinking が、名前が Package.kt で終わり expo.modules.core.interfaces.Package を import しているファイルを
// 見つけてつなぐ（expo-module.config.json の modules には書かない。書くと Module として作ろうとする）。
package expo.modules.noroshitor

import android.app.Application
import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

class NoroshiTorPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> {
    val listener = object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) {
        // 印がオンなら、ここで道を敷いて tor を動かす（中で失敗してもアプリは落とさない）
        TorRuntime.onApplicationCreate(application)
      }
    }
    return listOf(listener)
  }
}
