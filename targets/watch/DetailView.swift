import SwiftUI

// 通知の中身：だれが・何をしたか・本文。返信できるもの（メンション・返信・引用）には返信とリアクションのボタン
struct DetailView: View {
  @EnvironmentObject private var store: WatchStore
  let item: WatchItem
  @State private var composing: WatchAction?

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 6) {
          Image(systemName: item.kind.symbol).foregroundStyle(Theme.sub)
          Text(item.kind.label).font(Theme.mono).foregroundStyle(Theme.sub)
          Spacer()
          Text(item.date, style: .time).font(Theme.mono).foregroundStyle(Theme.sub)
        }
        Text(item.name).font(.headline)
        if let others = item.others, others > 0 {
          Text("ほか \(others) 人").font(.caption2).foregroundStyle(Theme.sub)
        }
        if let sats = item.sats {
          Text("⚡ \(sats) sats").font(.title3)
        }
        if let text = mainText {
          Text(text).font(.body)
        }
        if let snippet = item.snippet {
          Text(snippet)
            .font(.footnote)
            .foregroundStyle(Theme.sub)
            .padding(8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.panel, in: RoundedRectangle(cornerRadius: 8))
            .accessibilityLabel(Text("自分の投稿: \(snippet)"))
        }

        if let target = item.replyTo {
          answerButtons(target)
          ForEach(store.outgoing(for: target)) { o in
            OutgoingRow(outgoing: o)
          }
        }
      }
      .padding(.horizontal, 4)
    }
    .navigationTitle(item.name)
    .sheet(item: $composing) { action in
      if let target = item.replyTo {
        ComposeView(action: action, target: target, to: item.name)
      }
    }
  }

  private var mainText: String? {
    switch item.kind {
    case .like: return item.text.map(reactionLabel) ?? "❤️"
    case .repost: return nil
    default: return item.text
    }
  }

  @ViewBuilder
  private func answerButtons(_ target: String) -> some View {
    if store.payload.canSign {
      HStack {
        Button {
          composing = .reply
        } label: {
          Label("返信", systemImage: "arrowshape.turn.up.left.fill")
        }
        .tint(Theme.accent)
        .frame(minHeight: Theme.minTap)
        Button {
          composing = .react
        } label: {
          Label("リアクション", systemImage: "face.smiling")
            .labelStyle(.iconOnly)
        }
        .frame(minHeight: Theme.minTap)
        .accessibilityLabel("リアクション")
      }
    } else {
      Text("読むだけのログインです。返信は iPhone の noroshi で署名できるログインにしてください。")
        .font(.footnote)
        .foregroundStyle(Theme.sub)
    }
  }
}

extension WatchAction: Identifiable {
  var id: String { rawValue }
}

struct OutgoingRow: View {
  @EnvironmentObject private var store: WatchStore
  let outgoing: Outgoing

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(outgoing.request.action == .react ? reactionLabel(outgoing.request.text) : outgoing.request.text)
        .font(.footnote)
        .lineLimit(3)
      HStack {
        Image(systemName: symbol).foregroundStyle(color)
        Text(label).font(.caption2).foregroundStyle(Theme.sub)
      }
      if outgoing.state == .queued {
        Button("取り消す", role: .destructive) { store.cancel(outgoing.id) }
          .frame(minHeight: Theme.minTap)
      } else if outgoing.state == .failed {
        Button("送り直す") { store.retry(outgoing.id) }
          .frame(minHeight: Theme.minTap)
      }
    }
    .padding(8)
    .background(Theme.panel, in: RoundedRectangle(cornerRadius: 8))
  }

  private var symbol: String {
    switch outgoing.state {
    case .queued: return "clock"
    case .waiting: return "iphone"
    case .sent: return "checkmark.circle.fill"
    case .failed: return "exclamationmark.triangle.fill"
    }
  }

  private var color: Color {
    switch outgoing.state {
    case .sent: return .green
    case .failed: return .red
    default: return Theme.sub
    }
  }

  private var label: LocalizedStringKey {
    switch outgoing.state {
    case .queued: return "iPhone に送っています"
    case .waiting: return "iPhone で noroshi を開くと送られます"
    case .sent: return "送りました"
    case .failed: return failedLabel
    }
  }

  private var failedLabel: LocalizedStringKey {
    switch outgoing.error {
    case "read-only": return "読むだけのログインなので送れませんでした"
    case "not-found": return "元の投稿が見つかりませんでした"
    case "invalid": return "送れない内容でした"
    default: return "送れませんでした"
    }
  }
}
