// アプリの Java の通信（OkHttp・HttpURLConnection・Glide・ExoPlayer・expo-file-system・expo-updates）の道を決める。
// ProxySelector.setDefault と、React Native の OkHttp（OkHttpClientProvider の factory）に付ける。
//
// - 今回の起動で Tor の道を敷いていない：ふつうの道（NO_PROXY）
// - このパソコン（127.0.0.1・localhost・::1）：ふつうの道（開発のテスト用リレー。外へは出ない）
// - Tor がつながっている：Tor の SOCKS（127.0.0.1:<SocksPort>）
// - それ以外（つながる前・失敗・止まった）：つながらない場所（127.0.0.1:9）に向けて失敗させる。ふつうの道に戻さない
//
// 行き先の名前は SOCKS に名前のまま渡る（OkHttp は SOCKS のとき InetSocketAddress.createUnresolved で渡す。
// Java の SocksSocketImpl は名前のまま SOCKS5 の DOMAINNAME で送る）。端末で DNS を引かない。
package expo.modules.noroshitor

import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ProxySelector
import java.net.SocketAddress
import java.net.URI
import java.net.UnknownHostException
import okhttp3.Dns

internal object TorProxySelector : ProxySelector() {
  // 名前を付けずに作る（名前があると SocksSocketImpl が "localhost" を引き直し、::1 になることがある）
  private val LOOPBACK: InetAddress = InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1))

  /** つながらない場所。discard の 9 番は端末でふつう誰も待っていないので、すぐ断られる */
  private val BLACKHOLE = Proxy(Proxy.Type.SOCKS, InetSocketAddress(LOOPBACK, 9))

  private val LOOPBACK_HOSTS = setOf("127.0.0.1", "localhost", "::1", "0:0:0:0:0:0:0:1")

  fun isLoopbackHost(raw: String?): Boolean {
    if (raw == null) return false
    val host = raw.trim().removePrefix("[").removeSuffix("]").lowercase()
    return host in LOOPBACK_HOSTS
  }

  override fun select(uri: URI?): List<Proxy> {
    // ProxySelector の決まり：null は IllegalArgumentException
    if (uri == null) throw IllegalArgumentException("uri == null")
    return try {
      choose(uri)
    } catch (_: Throwable) {
      if (TorRuntime.activeThisLaunch) listOf(BLACKHOLE) else listOf(Proxy.NO_PROXY)
    }
  }

  private fun choose(uri: URI): List<Proxy> {
    if (!TorRuntime.activeThisLaunch) return listOf(Proxy.NO_PROXY)
    if (isLoopbackHost(uri.host)) return listOf(Proxy.NO_PROXY)
    val s = TorRuntime.snap
    if (s.phase == TorRuntime.PHASE_CONNECTED && s.port in 1..65535) {
      return listOf(Proxy(Proxy.Type.SOCKS, InetSocketAddress(LOOPBACK, s.port)))
    }
    return listOf(BLACKHOLE)
  }

  override fun connectFailed(uri: URI?, sa: SocketAddress?, ioe: IOException?) {
    // 何もしない（ほかの道を試させない）
  }

  /**
   * React Native の OkHttp に付ける DNS。Tor の道を敷いたら、このパソコンのほかは引かない。
   * SOCKS の道では OkHttp は DNS を呼ばないので、これが呼ばれるのは「ふつうの道」になってしまったとき
   * （OkHttp は URI から host を読めない URL では ProxySelector を呼ばず NO_PROXY にする）。そのときに失敗させる
   */
  val dns: Dns = object : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
      if (!TorRuntime.activeThisLaunch || isLoopbackHost(hostname)) return Dns.SYSTEM.lookup(hostname)
      throw UnknownHostException("Tor: no local DNS")
    }
  }
}
