import Foundation

// iPhone とやり取りする形。JS の src/nostr/watch/watchSpec.ts と同じ（WATCH_VERSION を変えたら両方を直す）
enum WatchSpec {
  static let version = 1
  static let maxReply = 500
}

enum WatchKind: String, Codable {
  case mention, reply, quote, like, zap, repost
}

struct WatchItem: Codable, Identifiable, Hashable {
  let key: String
  let kind: WatchKind
  let at: Int
  let actor: String
  let name: String
  let picture: String?
  let others: Int?
  let text: String?
  let snippet: String?
  let sats: Int?
  let replyTo: String?
  let unread: Bool

  var id: String { key }
  var date: Date { Date(timeIntervalSince1970: TimeInterval(at)) }
}

struct WatchPayload: Codable {
  let v: Int
  let at: Int
  let signedIn: Bool
  let canSign: Bool
  let unread: Int
  let items: [WatchItem]
  let quick: [String]
  let reactions: [String]

  static let empty = WatchPayload(v: WatchSpec.version, at: 0, signedIn: false, canSign: false, unread: 0, items: [], quick: [], reactions: [])
}

enum WatchAction: String, Codable {
  case reply, react
}

struct WatchRequest: Codable {
  let v: Int
  let id: String
  let action: WatchAction
  let target: String
  let text: String
  let at: Int
}

enum WatchResultStatus: String, Codable {
  case sent, failed, waiting
}

struct WatchResult: Codable {
  let v: Int
  let id: String
  let status: WatchResultStatus
  let error: String?
}

/** ウォッチの中の送信待ち。届いて結果が来るまで覚えておく */
struct Outgoing: Codable, Identifiable, Hashable {
  enum State: String, Codable {
    /** まだ iPhone に届いていない（取り消せる） */
    case queued
    /** iPhone に届いた。noroshi を開くと送られる */
    case waiting
    case sent
    case failed
  }

  let request: WatchRequest
  var state: State
  var error: String?

  var id: String { request.id }

  static func == (a: Outgoing, b: Outgoing) -> Bool { a.id == b.id && a.state == b.state && a.error == b.error }
  func hash(into h: inout Hasher) { h.combine(id) }
}

/** 文字盤のコンプリケーションと分け合う場所（App Group） */
enum SharedStore {
  static let unreadKey = "unread"
  static let updatedKey = "updatedAt"

  /** com.example.app.watchkitapp(.complication) → group.com.example.app.watch */
  static var groupId: String {
    let bundle = Bundle.main.bundleIdentifier ?? ""
    let main = bundle.range(of: ".watchkitapp").map { String(bundle[..<$0.lowerBound]) } ?? bundle
    return "group.\(main).watch"
  }

  static var defaults: UserDefaults? { UserDefaults(suiteName: groupId) }
}
