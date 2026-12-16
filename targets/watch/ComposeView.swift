import SwiftUI

// 返信・リアクションを選ぶ。返信は決まった言葉か、声・手書き（TextField）。送る前に確かめる
struct ComposeView: View {
  @EnvironmentObject private var store: WatchStore
  @Environment(\.dismiss) private var dismiss
  let action: WatchAction
  let target: String
  let to: String
  @State private var draft = ""
  @State private var confirming: String?

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        Text(action == .reply ? "\(to) さんに返信" : "\(to) さんにリアクション")
          .font(Theme.mono)
          .foregroundStyle(Theme.sub)
        if action == .reply {
          TextField("声か手書きで入力", text: $draft)
            .submitLabel(.send)
            .onSubmit { ask(draft) }
          ForEach(store.payload.quick, id: \.self) { phrase in
            Button(phrase) { ask(phrase) }
              .frame(maxWidth: .infinity, minHeight: Theme.minTap, alignment: .leading)
          }
        } else {
          LazyVGrid(columns: [GridItem(.adaptive(minimum: Theme.minTap))], spacing: 6) {
            ForEach(store.payload.reactions, id: \.self) { r in
              Button(reactionLabel(r)) { ask(r) }
                .font(.title3)
                .frame(minWidth: Theme.minTap, minHeight: Theme.minTap)
                .accessibilityLabel(r == "+" ? "いいね" : r)
            }
          }
        }
      }
    }
    .confirmationDialog(confirmTitle, isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }), titleVisibility: .visible) {
      Button(action == .reply ? "返信する" : "送る") {
        if let text = confirming {
          store.send(action, target: target, text: text)
          dismiss()
        }
      }
      Button("やめる", role: .cancel) { confirming = nil }
    } message: {
      if let text = confirming {
        Text(action == .react ? reactionLabel(text) : text)
      }
    }
  }

  private var confirmTitle: LocalizedStringKey {
    action == .reply ? "この返信を送りますか？" : "このリアクションを送りますか？"
  }

  private func ask(_ text: String) {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty, t.count <= WatchSpec.maxReply else { return }
    confirming = t
  }
}
