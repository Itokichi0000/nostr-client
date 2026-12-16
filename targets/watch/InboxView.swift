import SwiftUI

// 通知の一覧：メンション・返信・引用・リアクション・Zap・リポスト。新しい順、未読に印
struct InboxView: View {
  @EnvironmentObject private var store: WatchStore

  var body: some View {
    Group {
      if !store.hasPayload {
        EmptyState(symbol: "iphone", title: "iPhone で noroshi を開いてください", detail: "通知の一覧が届くと、ここに出ます。")
      } else if !store.payload.signedIn {
        EmptyState(symbol: "person.crop.circle.badge.questionmark", title: "ログインしていません", detail: "iPhone の noroshi でログインしてください。")
      } else if store.payload.items.isEmpty {
        EmptyState(symbol: "bell.slash", title: "通知はまだありません", detail: nil)
      } else {
        List(store.payload.items) { item in
          NavigationLink(value: item) {
            ItemRow(item: item)
          }
        }
        .navigationDestination(for: WatchItem.self) { item in
          DetailView(item: item)
        }
      }
    }
    .navigationTitle(store.payload.unread > 0 ? "通知 \(store.payload.unread)" : "通知")
  }
}

struct ItemRow: View {
  let item: WatchItem

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 4) {
        if item.unread {
          Circle().fill(Theme.accent).frame(width: 6, height: 6)
            .accessibilityLabel("未読")
        }
        Image(systemName: item.kind.symbol).font(.caption2).foregroundStyle(Theme.sub)
        Text(item.name).font(.headline).lineLimit(1)
        if let others = item.others, others > 0 {
          Text("+\(others)").font(.caption2).foregroundStyle(Theme.sub)
        }
      }
      if let body = rowText {
        Text(body).font(.footnote).lineLimit(2)
      }
      Text(item.date, style: .relative).font(Theme.mono).foregroundStyle(Theme.sub)
    }
    .frame(minHeight: Theme.minTap)
    .accessibilityElement(children: .combine)
  }

  private var rowText: String? {
    switch item.kind {
    case .like: return item.text.map(reactionLabel) ?? "❤️"
    case .zap: return item.sats.map { "⚡ \($0) sats" + (item.text.map { " " + $0 } ?? "") }
    case .repost: return item.snippet
    default: return item.text
    }
  }
}

struct EmptyState: View {
  let symbol: String
  let title: LocalizedStringKey
  let detail: LocalizedStringKey?

  var body: some View {
    ScrollView {
      VStack(spacing: 8) {
        Image(systemName: symbol).font(.title2).foregroundStyle(Theme.sub)
        Text(title).font(.headline).multilineTextAlignment(.center)
        if let detail {
          Text(detail).font(.footnote).foregroundStyle(Theme.sub).multilineTextAlignment(.center)
        }
      }
      .padding()
    }
  }
}
