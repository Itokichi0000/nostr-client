import SwiftUI

// 設計書のきまり：背景は黒、アクセントの色は未読の印と主なボタンだけ、等幅は見出しと時刻だけ
enum Theme {
  static let accent = Color.accentColor
  static let sub = Color.white.opacity(0.6)
  static let panel = Color.white.opacity(0.12)
  static let mono = Font.system(.caption2, design: .monospaced)
  static let minTap: CGFloat = 44
}

extension WatchKind {
  var symbol: String {
    switch self {
    case .mention: return "at"
    case .reply: return "arrowshape.turn.up.left.fill"
    case .quote: return "quote.bubble.fill"
    case .like: return "heart.fill"
    case .zap: return "bolt.fill"
    case .repost: return "arrow.2.squarepath"
    }
  }

  var label: LocalizedStringKey {
    switch self {
    case .mention: return "メンション"
    case .reply: return "返信"
    case .quote: return "引用"
    case .like: return "リアクション"
    case .zap: return "Zap"
    case .repost: return "リポスト"
    }
  }
}

/** 「+」は Nostr のいいね。ハートで見せる */
func reactionLabel(_ r: String) -> String {
  r == "+" ? "❤️" : r
}
