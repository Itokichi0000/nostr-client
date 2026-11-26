# Noroshi のコードの地図

> **English summary.** Noroshi is a Nostr client for iPhone / Android (Expo + React Native + TypeScript), also built as a web
> app (Vercel) and a Mac app (Electron, `desktop/`). Nostr protocol work is delegated to NDK (`@nostr-dev-kit/*`); this
> codebase adds screens, relay-connection policy, signature/forgery checks on top of NDK, and local storage. A small
> Node.js notification server lives in `server/`. Screens are in `src/app/` (one file = one screen, Expo Router);
> everything else is in `src/components/`, `src/nostr/`, `src/lib/`, `src/theme/`. Comments are in Japanese.

点検する人が「どこに何があるか」をつかむための地図です。くわしい経緯は開発リポジトリの `CLAUDE.md`・`HISTORY.md` にあります
（点検用の写しには入れていません）。セキュリティの読みどころは `SECURITY.md` にまとめています。

## 1. 全体

```
┌─ アプリ（src/。iPhone・Android・Web・Mac で同じコード）──────────────────────┐
│  画面 src/app/（Expo Router）                                                │
│    ↓                                                                         │
│  部品 src/components/   見た目 src/theme/   道具 src/lib/   言葉 src/i18n/    │
│    ↓                                                                         │
│  Nostr src/nostr/（NDK の上に、接続の方針・署名と偽物の確かめ・保存を足す）    │
│    ├─ リレー（WebSocket）                                                     │
│    ├─ 署名アプリ（NIP-46）／ブラウザ拡張（NIP-07）／端末の鍵（Keychain など）   │
│    ├─ ウォレット（NWC、NIP-47）・LNURL（Zap、NIP-57）                         │
│    └─ 画像の置き場（Blossom）                                                 │
└──────────────────────────────────────────────────────────────────────────────┘
desktop/   Mac アプリ（Electron）。Web 版を同梱して app:// で配り、鍵はキーチェーンで守る
server/    通知サーバー（Node.js）。自分の公開鍵宛てのイベントをリレーで見張り、ntfy・Expo Push で知らせる
```

- **秘密鍵はできるだけアプリに持たせない**：推奨は署名アプリ（NIP-46）。端末に置くときは Keychain（iPhone）・
  Keystore（Android）・キーチェーン（Mac）・パスワードで暗号化した ncryptsec（ブラウザ）だけ
- **暗号と署名は自分で書かない**：NDK・nostr-tools・@noble の部品を使う。自分で書いているのは「つなぎ」と「確かめ」だけ
- **他人が書いたものは疑う**：リレーから届くイベント・プロフィールの URL・LNURL の返事・NIP-05 の返事は、
  形・大きさ・時間・転送・宛先（家の中のアドレスか）を確かめてから使う

## 2. フォルダ

| 場所 | 中身 |
| --- | --- |
| `index.ts` | 起動の入口。iPhone・Android の手直し（`lib/pressableStyleFix`・`lib/crashGuard`）を画面より先に読む |
| `src/app/` | 画面。`(tabs)/` が下のメニューの 5 画面、`_layout.tsx` が全体の枠（テーマ・購読の開始・重ねる画面） |
| `src/components/` | 部品。まとまりごとのフォルダ（`note/` 投稿、`dm/` DM、`compose/` 投稿画面、`settings/` 設定、`plaza/` 広場、`overlay/` メニューと知らせ など） |
| `src/nostr/` | Nostr の処理。NDK の初期化（`ndk.ts`）、購読、送信、署名、DM、通知、Zap、ミュート、キャッシュ |
| `src/nostr/dm/` | DM（NIP-17 / NIP-59、古い NIP-04 は読むだけ）。`store.ts` に置き場・未読・NIP-42 の認証の方針（`relayAuthDefaultPolicy`）・相手の DM 用リレー（kind 10050）・受信・送信がまとまっている。封は `wrap.ts`、端末の保存は `db.ts`（Web は `db.web.ts`） |
| `src/nostr/marmot/` | グループチャット（Marmot / MLS）。暗号は marmot-ts に任せ、ここは NDK とのつなぎと保存 |
| `src/lib/` | 画面を持たない道具（保存・URL・安全な fetch・整形・効果音・設定）。`*.web.ts` は Web 版だけの中身 |
| `src/theme/` | 色・着せ替え・投稿の見た目 |
| `src/i18n/` | 英語の画面。`t("日本語の文")` が鍵で、訳は `en/*.ts` |
| `src/config/` | 初期のリレー・フィード・公式アカウントなど |
| `src/legal/`・`src/help/` | 利用規約・プライバシーポリシー、使い方の文 |
| `server/` | 通知サーバー（`server/src/watcher.js` 見張り、`server/src/http.js` 端末の登録、`server/src/verify.js` 署名の確かめ） |
| `modules/` | 自前のネイティブの部品。`nip55-signer/` は Android の署名アプリ（NIP-55。Amber など）の窓口（Kotlin。Intent と ContentResolver） |
| `desktop/` | Mac アプリ（`main.js` 本体、`preload.js` 画面からの窓口） |
| `public/`・`vercel.json` | Web 版の index.html と、公開のヘッダー（CSP など） |
| `tests/unit/` | 画面を持たない計算のユニットテスト（`npm run test:unit`） |
| `scripts/` | 確かめの道具（`e2e/` ブラウザでの自動の確認、`native-check.mjs` iPhone の部品の作りの確認、`regex-check.mjs` 正規表現の重さ）、ビルドと配布 |

ファイル名のきまり：

- `foo.ts` と `foo.web.ts` があれば、Web 版（ブラウザ・Mac アプリ）は `.web.ts` を使う（Metro が選ぶ）。`foo.native.ts` は iPhone・Android だけ
- `*Math.ts`・`*Spec.ts` は画面も保存も持たない計算だけのファイル（ユニットテストから直接読む）
- 1 つの機能の決まり（「〜は〜だけを通す」）は、ファイルの先頭のコメントに書いてある

## 3. 主な流れ

### 起動

1. `index.ts` → `src/app/_layout.tsx`
2. `src/nostr/ndk.ts` が NDK を作る。先に `eventIdFix.ts`（届いたイベントの id を中身から計算し直す）・`signers.ts`（保存した署名者の種類の登録）を読む
3. `src/nostr/Services.tsx` が、ログイン中のアカウントの長く続く購読（DM・通知・ミュート・リスト）を始める

### 読む（タイムライン）

- `src/nostr/useNoteFeed.ts`：一覧の購読・さかのぼり・新着のため込み
- `src/components/NoteList.tsx`：FlashList で描く。見えている行だけ署名を確かめ（`verifyShown.ts`）、反応の数を聞く（`stats.ts`）
- 1 件だけ取り寄せるときは `eventLoader.ts`（ためてまとめて聞き、確かめてから返す）

### 書く（投稿・リアクション）

- 組み立て：`src/nostr/actions.ts`（`signNote`・`publishNote`・返信のタグは `replyTags.ts`）
- 署名：`src/nostr/signers.ts` の `signEvent`（上限時間・書き手の確かめ・秘密鍵が文に入っていないかの止め）
- 送り先：`src/nostr/publishTargets.ts`（NIP-65 のアウトボックス）
- 送信：`src/nostr/publishFast.ts`（1 つ目のリレーが受け取ったら返り、残りは裏で。黙った接続はつなぎ直して 1 回だけ送り直す）

### DM

- 受信：`dm/store.ts` の `startDmSync` → 封筒（kind 1059）を確かめてから `decryptOne` で開く → 端末に保存（`dm/db.ts`、Web は `db.web.ts`）
- 送信：`dm/store.ts` の `deliver`（相手の DM 用リレー kind 10050 を `inboxRelays` で調べる → 宛先ごとに封をする → 送る → 自分宛ての控え）

### Zap（お金）

- `src/nostr/wallet.ts`：LNURL の問い合わせ（`zapFetch`）・請求書の金額の確かめ（`lnPay`）・ウォレットへの支払い（`payChecked`）
- `src/nostr/nwc.ts`：NWC（NIP-47）。ウォレット本人の返事だけを受ける
- 受け取った Zap：`zapReceipt.ts`（受領を読む）・`zapProvider.ts`（自分のサーバーが書いた受領か）

### リレーの接続

- `relayUse.ts`：リレーを持つ・手放す（`holdRelay` / `releaseRelay`）と、用途ごとのリレーの組
- `relayHealth.ts`：見張り番（切れたリレーのつなぎ直し・黙った接続の確かめ）。今すぐつなぐのは `connectNow` だけ
- `reconnect.ts`：つなぎ直したリレーへの購読の送り直し（since 付き）
- `lib/relayUrl.ts`：つないでよい URL か（家の中・このパソコンを指す URL を断る）

## 4. 確かめ方

```bash
npm ci
npm run typecheck      # 型
npm run lint           # Lint
npm run test:unit      # ユニットテスト（Node だけで動く）
npm run check:native   # iPhone・Android の部品の作りと、src の正規表現の重さ
npm run check:i18n     # 英語の訳の抜け
npm run e2e            # ブラウザでの自動の確認（Web 版を作り、テスト用リレーを立てて動かす。数十分かかる）
cd server && npm ci && npm test   # 通知サーバー
```

e2e は `--only=名前の一部` で絞れます。テスト用のリレーは `scripts/dev-relay.mjs`（公開のリレーにはつながない設定で動く）。
