import ExpoModulesCore

// Noroshi の Apple Watch（iPhone）：起動したら WCSession を動かす。
// ウォッチからの頼みは、JS が動く前に届いても NoroshiWatchSession が預かる
public class NoroshiWatchAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    NoroshiWatchSession.shared.activate()
    return true
  }
}
