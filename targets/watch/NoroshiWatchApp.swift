import SwiftUI

// Noroshi の Apple Watch アプリ。iPhone の noroshi から届いた通知を見て、短く返す（docs/watch-app.md）
@main
struct NoroshiWatchApp: App {
  @StateObject private var store = WatchStore.shared

  init() {
    WatchStore.shared.activate()
  }

  var body: some Scene {
    WindowGroup {
      NavigationStack {
        InboxView()
      }
      .environmentObject(store)
      .tint(Theme.accent)
    }
  }
}
