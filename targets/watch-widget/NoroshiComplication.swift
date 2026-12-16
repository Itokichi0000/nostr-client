import SwiftUI
import WidgetKit

// 文字盤のコンプリケーション：noroshi の未読の数。タップするとウォッチのアプリが開く
// 数はウォッチのアプリが App Group に書いたもの（WatchStore）。秘密の情報は入っていない

private enum Shared {
  static let unreadKey = "unread"

  /** com.example.app.watchkitapp.complication → group.com.example.app.watch */
  static var groupId: String {
    let bundle = Bundle.main.bundleIdentifier ?? ""
    let main = bundle.range(of: ".watchkitapp").map { String(bundle[..<$0.lowerBound]) } ?? bundle
    return "group.\(main).watch"
  }

  static func unread() -> Int {
    UserDefaults(suiteName: groupId)?.integer(forKey: unreadKey) ?? 0
  }
}

struct UnreadEntry: TimelineEntry {
  let date: Date
  let unread: Int
}

struct UnreadProvider: TimelineProvider {
  func placeholder(in context: Context) -> UnreadEntry {
    UnreadEntry(date: Date(), unread: 3)
  }

  func getSnapshot(in context: Context, completion: @escaping (UnreadEntry) -> Void) {
    completion(UnreadEntry(date: Date(), unread: context.isPreview ? 3 : Shared.unread()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<UnreadEntry>) -> Void) {
    // 数が変わるとウォッチのアプリが reloadAllTimelines を呼ぶ。念のため 30 分ごとにも読み直す
    let entry = UnreadEntry(date: Date(), unread: Shared.unread())
    completion(Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(30 * 60))))
  }
}

struct UnreadView: View {
  @Environment(\.widgetFamily) private var family
  let entry: UnreadEntry

  private var count: String { entry.unread > 99 ? "99+" : "\(entry.unread)" }

  var body: some View {
    Group {
      switch family {
      case .accessoryCircular:
        ZStack {
          AccessoryWidgetBackground()
          VStack(spacing: 0) {
            Image(systemName: "flame.fill").font(.caption2)
            Text(count).font(.system(.title3, design: .rounded)).minimumScaleFactor(0.5)
          }
        }
      case .accessoryCorner:
        Image(systemName: "flame.fill")
          .widgetLabel { Text(entry.unread > 0 ? "未読 \(count)" : "noroshi") }
      case .accessoryInline:
        Label(entry.unread > 0 ? "noroshi 未読 \(count)" : "noroshi", systemImage: "flame.fill")
      default:
        HStack {
          Image(systemName: "flame.fill").font(.title3).widgetAccentable()
          VStack(alignment: .leading) {
            Text("noroshi").font(.headline)
            Text(entry.unread > 0 ? "未読 \(count) 件" : "新しい通知はありません").font(.caption)
          }
          Spacer(minLength: 0)
        }
      }
    }
    .containerBackground(.clear, for: .widget)
    .accessibilityLabel(Text("noroshi の未読 \(entry.unread) 件"))
  }
}

@main
struct NoroshiComplication: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "NoroshiUnread", provider: UnreadProvider()) { entry in
      UnreadView(entry: entry)
    }
    .configurationDisplayName("noroshi")
    .description("未読の通知の数")
    .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryInline, .accessoryRectangular])
  }
}
