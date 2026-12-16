# Apple Watch 版（v1）

iPhone の Noroshi に届いた通知を Apple Watch で見て、短く返すためのアプリです。設計は Claude Doc「noroshi Apple Watch版 設計書（Claude Code向け）」、決めたことは `CLAUDE.md` の 10-125 章。

## できること・しないこと

| できる（v1） | しない（v1） |
| --- | --- |
| 通知の一覧（メンション・返信・引用・リアクション・Zap・リポスト）、新しい順、未読に印 | ホームのタイムライン・新しい投稿・DM |
| 通知の中身（だれが・本文・自分の投稿の書き出し・Zap の額） | ウォッチだけで使う（iPhone なしでリレーにつなぐ） |
| メンション・返信・引用への返信（決まった言葉・声・手書き）とリアクション。送る前に確かめる | ウォッチに鍵を置く |
| 文字盤のコンプリケーション（未読の数） | 決まった言葉を変える設定（v2 で） |

## しくみ

```
iPhone の Noroshi（JS）                    modules/noroshi-watch（Swift）        ウォッチ（targets/watch）
alerts.ts の一覧 ──watchSync.native.ts──▶ setContext ──applicationContext──▶ WatchStore → 一覧・詳細
                                                                                │ 未読の数 → App Group → コンプリケーション
publishNote / reactTo ◀── 済ませる ◀── pendingRequests ◀── sendMessage / transferUserInfo ◀── 返信・リアクション
                     └──────── sendResult ──────────────────────────────▶ 送信待ちの印（送った・失敗）
```

- 形（JSON）は `src/nostr/watch/watchSpec.ts` と `targets/watch/Models.swift`。`WATCH_VERSION` を変えたら両方を直す
- ウォッチは WebSocket を使えない（Apple の TN3135）ので、リレーにはつながない。一覧も送信も iPhone を通す
- **秘密鍵はウォッチに渡さない**。渡すのは表示用の一覧だけ。署名は iPhone の署名者（Face ID の鍵・Clave など）がする
- 頼みは iPhone の Noroshi が**前に出ているときだけ**済ませる（Face ID の鍵は裏で 10 分たつと閉じ、NIP-46 は裏で答えを待てない）。閉じているあいだの頼みは `UserDefaults` に預かり、開いたときに送る。ウォッチには「iPhone で noroshi を開くと送られます」と出る
- 同じ頼みを二度送らない：頼みの id を iPhone が覚える（最後の 200 件、`watch.done.<pubkey>`）
- 宛先は、ウォッチに渡した一覧にある返信できる投稿だけ。ほかの id は断る（`parseRequest`）
- Tor をオンにしているときは、アイコンの URL を渡さない（ウォッチは Tor を通らずに画像を取りに行くため）
- 出さない通知（ミュート・通知を切った会話・安全の設定）は、ウォッチにも出さない（`currentAlertSilencer`）
- Noroshi が閉じているあいだに来た通知は、今までどおりプッシュ通知（ntfy・Expo）でウォッチに届く

## ターゲット

`@bacons/apple-targets` が `npx expo prebuild` のときに Xcode のターゲットを作る。`ios/` は手で直さない。

| フォルダ | ターゲット | Bundle ID | 最低の watchOS |
| --- | --- | --- | --- |
| `targets/watch` | NoroshiWatch（ウォッチのアプリ） | `<iPhone の Bundle ID>.watchkitapp` | 10.0 |
| `targets/watch-widget` | NoroshiWatchWidget（コンプリケーション） | `<iPhone の Bundle ID>.watchkitapp.complication` | 10.0 |

- App Group は `group.<iPhone の Bundle ID>.watch`。ウォッチのアプリとコンプリケーションが未読の数を分け合うだけに使う（iPhone のアプリは使わない）
- `targets/*/Info.plist` は prebuild が作る。`targets/*/Assets.xcassets` は毎回作り直すので Git に入れない
- 版（MARKETING_VERSION）は iPhone のアプリと同じになる
- `IOS_BUNDLE_ID` で Bundle ID を変えると、ウォッチの Bundle ID と App Group も一緒に変わる

## 作り方（Mac）

```sh
APPLE_TEAM_ID=<チームの ID> npx expo prebuild --platform ios --clean
npx expo run:ios --device
```

- `APPLE_TEAM_ID` を渡すと、ウォッチの 2 つのターゲットにも同じチームが入る。渡さないときは Xcode で 2 つのターゲットのチームを選ぶ
- 無料の Apple ID（個人チーム）で App Group などの署名が通らないときは `NOROSHI_NO_WATCH=1` を付けると、ウォッチのアプリを作らずに今までどおりビルドできる
- ウォッチに入れるには、Xcode のスキームで NoroshiWatch を選び、ペアリングした Apple Watch に向けて Run する（iPhone のアプリが先に入っていること）
- EAS Build：はじめてのときは、新しい 2 つの Bundle ID のプロファイルを作る（`eas build -p ios` が聞いてくる。App Group も Apple Developer に作る）

## 実機で確かめること

- [ ] iPhone で Noroshi にログインして開くと、ウォッチの一覧に通知が出る（新しい順、未読に印）
- [ ] 通知タブを見て既読にすると、ウォッチの印と未読の数が消える
- [ ] 文字盤にコンプリケーションを置くと、未読の数が出る。増えると変わる
- [ ] メンションに決まった言葉で返信すると、確かめたあとに送られ、iPhone のスレッドに返信（NIP-10 の e・p タグ）が出る
- [ ] 声・手書きで返信できる
- [ ] リアクション（❤️ は「+」）を送ると、相手の投稿に付く（NIP-25）
- [ ] iPhone の Noroshi を閉じてから返信すると「iPhone で noroshi を開くと送られます」と出て、開くと送られる
- [ ] 送る前の「取り消す」で、iPhone に届く前の頼みを消せる
- [ ] 読むだけのログイン（npub）では返信ボタンが出ず、「読むだけのログイン」と出る
- [ ] Tor をオンにすると、ウォッチにアイコンの URL が届かない
- [ ] ミュートした人の通知がウォッチにも出ない
- [ ] ウォッチの中に秘密鍵がない（`payload.json`・`outbox.json`・App Group に一覧と未読の数しかない）
- [ ] 文字の大きさ（Dynamic Type）を大きくしても読める。Digital Crown で一覧を動かせる

## これから（v2 で考えること）

- 決まった言葉・リアクションを設定で変える
- 英語などの画面の言葉（ウォッチの画面はいま日本語だけ。クイック返信の言葉は iPhone の言語で訳して渡している）
- Zap を送る・DM を読む
- 通知をウォッチ用に作り直す（いまは iPhone の通知がそのまま届く）
