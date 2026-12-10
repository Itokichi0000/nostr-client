import ExpoModulesCore

// Noroshi の Tor（iPhone）：起動したら tor を起こす（docs/notes/tor-native.md）。
// 道（URLSession の SOCKS）は、もっと前の NoroshiTorBoot の +load が敷いている。ここでは、敷いた起動のときだけ tor を動かす
public class NoroshiTorAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    if NoroshiTorBoot.isActiveThisLaunch() {
      NoroshiTorManager.shared.start()
    }
    return true
  }
}
