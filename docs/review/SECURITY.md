# セキュリティ（Security）

## Reporting a vulnerability (English)

Please **do not** open a public issue or pull request for a security problem. Report it privately instead:

- GitHub: **Security → Report a vulnerability** on this repository (private report), or
- Nostr DM to `npub1p0fxutfpzsvxs0wc7gl5nt4p29j8wmkjrzaag4zx2yx0daljntdsrjkxzq`, or
- email to hesedahu@sika3.com

Include the file and line, what happens (which input leads to what), and the app version or platform if you know it.
Never send real secrets (private keys, wallet connection strings). Fixes are made in the development repository and
published here; this repository has no history and is regenerated from it.

The rest of this document (in Japanese) lists what we protect, where the security-relevant code lives, and the known
risks we have accepted, so you can skip them. `ARCHITECTURE.md` is a map of the codebase.

## 弱いところを見つけたとき

このリポジトリは、配っている Noroshi（のろし）と同じコードを、履歴なしで公開しているものです。
直しは開発のリポジトリで行い、ここに写し直します。セキュリティの問題は、PR ではなく次の方法で知らせてください。

- **公開の issue・PR には書かないでください**。このリポジトリの「Security → Report a vulnerability」（非公開の報告）か、
  Nostr の DM（`npub1p0fxutfpzsvxs0wc7gl5nt4p29j8wmkjrzaag4zx2yx0daljntdsrjkxzq`）・メール（hesedahu@sika3.com）で知らせてください
- 書いてほしいこと：ファイルと行、起こること（どんな入力で何が起きるか）、どの版・端末で起きるか（わかれば）
- 鍵・接続文字列など、本物の秘密は送らないでください

コードの地図は `ARCHITECTURE.md`、動かし方は `README.md` にあります。

## 守りたいもの

1. **秘密鍵（nsec）** と **NWC の接続文字列**（ウォレットからお金を動かせる）：ログ・保存・ソースに出さない。外へ送らない
2. **ほかの人になりすまされないこと**：偽の署名のイベント・偽のプロフィール・偽の Zap の受領を本物として扱わない
3. **お金**：頼んだ額と違う請求書を払わない。偽の宛先に払わない。払えたかを正しく判断する
4. **DM の中身**：暗号文のまま送り、復号したものは端末の中にだけ置く。ログアウトで消す
5. **利用者の居場所・行動**：開いただけで、知らないサーバー・リレーに IP や公開鍵を知らせない

## 読みどころ

| 何を | どこを読むか |
| --- | --- |
| 端末に鍵を置く（Face ID / Keychain・Android Keystore） | `src/nostr/biometricSigner.ts`、`src/lib/secrets.ts`、`src/nostr/keyUnlock.ts` |
| ブラウザ・Mac での鍵の置き方（ncryptsec・Mac のキーチェーン） | `src/nostr/biometricSigner.web.ts`、`desktop/main.js`（`safeStorage`・Touch ID）、`desktop/preload.js` |
| リモート署名（NIP-46） | `src/nostr/nip46.ts`（NDK の手直しを含む）、`src/nostr/signCheck.ts`（返ってきた署名を確かめる・署名アプリのエラーを読む） |
| Android の署名アプリ（NIP-55。Amber など） | `src/nostr/nip55.ts`・`src/nostr/nip55Math.ts`（返ってきた署名を確かめる・断られたら Intent に切り替えない）、`modules/nip55-signer/android/`（Kotlin の窓口。暗号はしない） |
| 署名の入口（書き手の確かめ・上限時間・秘密鍵が文に入っていないか） | `src/nostr/signers.ts`、`src/lib/secretText.ts` |
| ログインの記録・アカウントの切り替え・ログアウトで消すもの | `src/nostr/sessionStorage.ts`、`src/nostr/sessionGuard.ts`、`src/nostr/forgetAccount.ts` |
| 新しい鍵・12 語（NIP-06） | `src/nostr/seedWords.ts`、`src/nostr/newAccount.ts` |
| 偽の署名・同じ id の写し | `src/nostr/eventIdFix.ts`、`src/nostr/sigQueue.ts`（`verified`）、`src/nostr/genuineCopies.ts`、`src/nostr/verifyShown.ts` |
| 端末のキャッシュに偽物を書かない | `src/nostr/cache.ts` |
| 自分の一覧を偽の新しい版で上書きしない | `src/nostr/actions.ts`（`fetchLatestOwn`）、`src/nostr/verifiedProfile.ts`、`src/nostr/useVerified.ts` |
| Zap・LNURL・請求書 | `src/nostr/wallet.ts`（`zapFetch`・`lnPay`・`payChecked`・`checkedZapper`）、`src/nostr/zapReceipt.ts`、`src/nostr/zapProvider.ts`、`src/nostr/zapWatch.ts` |
| ウォレット（NWC / NIP-47） | `src/nostr/nwc.ts`、`src/nostr/nwcPairing.ts` |
| DM（NIP-17 / NIP-59 / NIP-44）と NIP-42 の認証 | `src/nostr/dm/store.ts`（受信・復号 `decryptOne`・送信 `deliver`・認証の方針 `relayAuthDefaultPolicy`・相手の DM 用リレー `inboxRelays`）、`src/nostr/dm/wrap.ts`、既読・入力中は `src/nostr/dm/receipts.ts` |
| DM の写真・動画の暗号化 | `src/lib/fileCrypto.ts`、`src/lib/upload.ts`、`src/lib/dmMedia.ts` |
| グループチャット（Marmot / MLS） | `src/nostr/marmot/`（暗号は marmot-ts。`cryptoNative.ts` は検証済みの部品のつなぎだけ） |
| 外への fetch（時間・大きさ・転送・家の中のアドレス） | `src/lib/safeFetch.ts`、`src/lib/urlParts.ts`、`src/nostr/nip05.ts`、`src/lib/ogp.ts`、`src/nostr/relayInfo.ts`、`src/nostr/identities.ts` |
| つないでよいリレー | `src/lib/relayUrl.ts`（`isSafeRelayUrl`）、`src/nostr/ndk.ts`（`relayConnectionFilter`）、`src/nostr/blockedRelays.ts` |
| 開いてよいリンク・読んでよい画像の URL | `src/lib/openUrl.ts`、`src/lib/mediaUrl.ts` |
| 他人の文字列に当てる正規表現（重さ） | `scripts/regex-check.mjs` が src の正規表現を全部測る |
| リンク（`satsosnostr://`）から開く画面 | `src/app/` の各画面（開いただけで署名・支払い・知らないリレーへの接続をしないこと） |
| プライバシーロック | `src/lib/privacyLock.ts`、`src/lib/privacyAuth.ts`、`src/components/privacy/PrivacyLock.tsx` |
| 秘密のコピー（60 秒で消す） | `src/lib/secretClipboard.ts` |
| 例外の記録に秘密を残さない | `src/lib/crashGuard.native.ts`、`src/nostr/diagnostics.ts` |
| Mac アプリ（Electron）の守り | `desktop/main.js`（`contextIsolation`・`sandbox`・窓口の送り主の確かめ `guarded` / `fromApp`・外へ開くリンク・fuses） |
| Web 版の公開ヘッダー（CSP など） | `vercel.json` |
| 通知サーバー | `server/src/http.js`（端末の登録、NIP-98）、`server/src/verify.js`（署名と写しの確かめ）、`server/src/watcher.js`、`server/src/lnurl.js`、`server/src/bunker.js` |

## わかっていて残しているもの

読む時間を節約できるよう、知っていて直していないものを書いておきます（理由つき）。これらに新しい攻め方が見つかったときは、ぜひ知らせてください。

**お金**

- ほかの人の投稿の Zap の合計は、受領を書いたのがその人の Lightning アドレスのサーバーかを確かめていない（確かめると、どの投稿を見ているかが相手のサーバーにわかる）。自分宛ての Zap の通知だけは確かめている
- NWC の接続文字列は、ウォレットのアプリからアプリのリンク（`satsosnostr://`）で戻ってくる。同じ名前を名乗るほかのアプリに横取りされうるので、ウォレットの側で上限を小さくするよう画面に書いている

**通信とプライバシー**

- DM を送るとき、相手の DM 用リレーに自分の鍵で認証する（NIP-42）ので、そのリレーには「だれに DM を送ったか」がわかる（認証しないと送れないリレーがあるため）
- 足あと・Kemuri の「見ました」の封筒の外に k タグ（2771・2772）が出ている（通知サーバーが DM として知らせないため。どちらも初期はオフ）
- リンクのプレビュー（初期オン）は、開いた人の IP を相手のサイトに知らせる。設定でオフにできる
- Blossom の認可（kind 24242）に server タグを付けていない（対応していないサーバーがあるため）。リレーの認証（kind 22242）に期限がない（NDK が署名する）
- NDK の pool monitor が、書き手のある購読を「使うと決めたリレー」全部へ広げる
- 署名だけ壊した DM の封筒が先に届くと、まだ開いていないあいだに届いた本物の写しを捨てることがある（次の読み直しで読める。悪いリレーが自分のリレーにいるときだけ）
- iPhone・Android で、大きさを書かずに返し続けるサーバーの DM のファイルは、時間の上限だけで止めている

**配布と鍵の外の守り**

- EAS Update（ビルドし直さずに JavaScript を届けるしくみ）は署名していない（`codeSigningCertificate` 未設定）。開発者の Expo のアカウントか、開発のリポジトリの main に書ける人は、全員のアプリに JavaScript を届けられる
- Mac アプリは Apple の署名をしていない（ad-hoc）。asar の改ざんの確かめ（`enableEmbeddedAsarIntegrityValidation`）は入れていない
- Web 版の CSP の `script-src` に `blob:` がある（音声ルームの AudioWorklet を @moq/watch が blob: の URL で読むため）。HTML を差し込める場所はいまのところない
- Web 版の CSP に `ws://localhost` が残っている（自動の確認が使う。アプリの側で家の中のリレーを断っている）
- Web 版（ブラウザ）では、復号した DM・グループの鍵がブラウザの保存（localStorage・IndexedDB）に暗号化せずに入る（iPhone 版の SQLite と同じ扱い。ログアウトで消す）
- 秘密鍵を表示する画面のスクリーンショット・録画は止めていない（ネイティブの部品が要る）

## 確かめの道具

```bash
npm ci
npm run typecheck && npm run lint
npm run test:unit
npm run check:native   # iPhone の部品の作り・正規表現の重さ
npm run e2e            # ブラウザでの自動の確認（偽の署名・偽のプロフィール・DM の守りなどの確認を含む）
cd server && npm ci && npm test
```

e2e のテスト用リレー（`scripts/dev-relay.mjs`）は、`ALLOW_BAD_SIG=1` で署名の壊れたイベント・同じ id の偽物も配れます。
「偽の〜」「署名の正しくない〜」で始まる確認が、その守りを確かめています（`npm run e2e -- --only=偽`）。
