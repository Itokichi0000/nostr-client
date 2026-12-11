// Noroshi の Tor（iPhone）：URLSession の設定に、iOS 17 からの SOCKSv5（proxyConfigurations）を付ける。
//
// URLSessionConfiguration.proxyConfigurations は Network の Swift の拡張にしかなく、Objective-C からは見えない
// （NSURLSession.h には書かれていない）。そのため NoroshiTorBoot.m の NoroshiTorApplyProxy から、
// クラスの名前（NoroshiTorProxyConfig）で探してこれを呼ぶ。付けられなかったとき（iOS 16）は false を返し、
// 呼んだ側が connectionProxyDictionary の SOCKS5 に切り替える。
import Foundation
import Network

@objc(NoroshiTorProxyConfig)
public final class NoroshiTorProxyConfig: NSObject {
  /// 付けられたら true。port は Tor の SOCKS の番号（NoroshiTorSocksPort）
  @objc(applyToConfiguration:port:)
  public static func apply(to configuration: URLSessionConfiguration, port: UInt16) -> Bool {
    guard #available(iOS 17.0, *) else { return false }
    guard let socksPort = NWEndpoint.Port(rawValue: port) else { return false }
    var proxy = ProxyConfiguration(socksv5Proxy: .hostPort(host: "127.0.0.1", port: socksPort))
    // Tor につながらないとき、ふつうの道へ逃がさない
    proxy.allowFailover = false
    // このパソコン（開発のテスト用リレー）だけは Tor に通さない
    proxy.excludedDomains = ["localhost", "127.0.0.1", "::1"]
    configuration.proxyConfigurations = [proxy]
    return true
  }
}
