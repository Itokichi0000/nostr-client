# 音声ルーム（声で話す部屋）の報告（2026-11-20、作業者 audio-rooms）

> **2026-11-27 追記**：iPhone・Android も、ネイティブの部品（`modules/moq-audio`、moq-ffi）で声を聞けるようにし、同じ日に話せるようにした（CLAUDE.md 10-117 章）。
> 権限：iPhone の NSMicrophoneUsageDescription を本当の説明に、Android は RECORD_AUDIO を外す指定（blockedPermissions）をやめて部品のマニフェストで持つ。裏で話し続ける（UIBackgroundModes の audio）・割り込みは次の段。
>
> **2026-11-20 追記**：本人が案 1（Web・Mac だけ MoQ）を選び、まとめ役が声を運ぶ部品を足した（CLAUDE.md 10-107 章、`src/nostr/audioRooms/moqTransport.web.ts`）。
> 下の「権限の変更：なし」のうち、Web の Permissions-Policy・Mac の許可の求めと Info.plist は 10-107 章で変えた。iPhone・Android は変えていない。

## いちばん大事なこと：Nests はもう LiveKit を使っていない

決まっていたこと（「声を運ぶサーバーは Nostr Nests、声は LiveKit」）のうち、**LiveKit の部分はいまの Nests と合わない**ことがわかった。
そのため、**LiveKit のライブラリ（livekit-client・@livekit/react-native・@livekit/react-native-webrtc など）は足していない**。
マイクの許可（iPhone・Android・Mac・Web）も**戻していない**（マイクを使う部品がないのに許可の説明文だけ足すと、App Store の審査で「使わない許可」と言われるため）。

確かめたこと（2026-11-20）：

- Nests のソースは `github.com/nostrnests/nests`（`v0l/nests` は見つからなかった）。README・`NestsUI-v2`・`moq-auth` を読んだ
- いまの Nests は、声を **MoQ（Media over QUIC。ブラウザの WebTransport と WebCodecs）** で運ぶ（`@moq/lite`・`@moq/publish`・`@moq/watch`）。
  `NestsUI-v2/src/hooks/useRoomList.ts` は、streaming が `wss+livekit://` の部屋を**捨てている**
- 前の LiveKit の API（`API.md` の `PUT /api/v1/nests`・`GET /api/v1/nests/<id>` で LiveKit の JWT）は、**nostrnests.com ではもう動いていない**
  （`https://nostrnests.com/api/v1/nests` は SPA の HTML を返す）
- 札（JWT）をもらうところは `https://moq-auth.nostrnests.com/auth`（動いている。`/health` は `{"status":"ok"}`、CORS は `*`）
- iPhone・Android（React Native）には WebTransport も WebCodecs もない。`@moq/lite` には WebSocket の予備があるが、声を出す・録る（WebCodecs・Web Audio）がないので、
  ネイティブの部品なしには動かない。Nests の Android アプリは Capacitor（WebView）で同じ Web のコードを動かしている

なので今回は、**声の運び方に関係なく使える部分（Nostr の部屋・いる・手を挙げる・チャット・作る・話す人にする・終える、札をもらう NIP-98）を全部作り、
声を運ぶ部品は差し替えられる口（`transport.ts`）にした**。この版では声を運ぶ部品が入っていないので、部屋の画面は
「この版では声はまだ聞けません」と「Nests で開く」（`https://nostrnests.com/room/<naddr>`）を出し、「入って聞く」は出さない。

### 声を運ぶ部品を決めるときの案（本人に決めてもらうこと）

1. **Web・Mac だけ MoQ**：`@moq/watch`・`@moq/publish`（MIT / Apache-2.0）を Web 版で使えば、いまの Nests と本当に声でやりとりできる（Mac アプリは Chromium なので WebTransport がある。
   Safari は WebTransport・WebCodecs の対応による）。気をつけること：版が 0.x で動きが速い（`@moq/publish` の最新 0.5.6 は 2026-11-07 で 2 週間たっていない）、
   `@libav.js`（wasm）を使う道があり、CSP に `'wasm-unsafe-eval'` が要るかもしれない、Web 版の束ねたファイルの `eval(`・`new Function` を確かめる（10-17 章）。
   iPhone・Android は今のまま「Nests で開く」
2. **iPhone・Android も MoQ**：MoQ のネイティブの実装（Rust の moq を Expo のネイティブの部品にする）が要る。大きな作業で、ビルドし直しが要る
3. **LiveKit**（はじめの案）：LiveKit を運ぶ自前のサーバー（前の Nests の API の形）を立てるなら使える。nostrnests.com とは声がつながらない（部屋の一覧・チャットは同じ）

どれにするかで、マイクの許可（下の「権限」）を戻す範囲が決まる。

## 確かめた仕様

- NIP-53（`nostr-protocol/nips` の 53.md、2026-11-20）：kind 30312（Meeting Space。原文は `room`・status `open / private / closed`・`service`）、
  kind 10312（Room Presence。`["a", 部屋, relay, "root"]`・`["hand", "1"]`。置き換え型で 1 人 1 部屋）、kind 1311（Live Chat。a タグ）
- Nests の部屋（`NestsUI-v2/src/lib/room.ts`・`pages/NewRoom.tsx`）：kind 30312 で、タグは `d`（UUID v4）・`title`・`status`（live / planned / ended）・`starts`・`color`・
  `streaming`（MoQ のリレー `https://moq.nostrnests.com:4443`）・`auth`（`https://moq-auth.nostrnests.com`）・`relays`・`summary`。p タグの役目は `host`・`admin`・`speaker`
- いる（`hooks/usePresence.ts`）：`["a", 部屋]`・`["hand","0|1"]`・`["publishing","0|1"]`・`["muted","0|1"]`・`["onstage","0|1"]`。2 分ごとに出し直す。出るときは何も出さない
- 一覧（`hooks/useRoomList.ts`）：30312 を 7 日前から 200 件、10312 を 10 分前から 500 件。live は「10 分以内のいるがある」か「10 分以内に出された」部屋だけ
- 札（`moq-auth/src/index.ts`・`nostr.ts`、`NestsUI-v2/src/transport/auth.ts`）：`POST <auth>/auth`、`Authorization: Nostr <base64 の NIP-98>`（kind 27235、`u`・`method`。
  payload は見ない。前後 60 秒・同じイベントは 2 分のあいだ 1 回）、本文 `{ namespace: "nests/30312:<pubkey>:<d>", publish }`、返事 `{ token }`（JWT、10 分。
  `put` は publish のときだけ自分の公開鍵）。名前空間は `nests/<数字>:<64 桁>:<英数字と . _ ->` だけ受け付ける
- 声（`transport/moq-transport.ts`）：MoQ のリレーに `<relay>/<namespace>?jwt=<札>` でつなぎ、話す人は自分の公開鍵の名前で声を出す。話しているかの判定（音量）はない
- 管理のコマンド（kind 4312：ミュート・追い出し）は作っていない

## 作ったもの

- `src/nostr/audioRooms/model.ts`：計算だけ（部屋・いるの読み書き・ライブの判定・役目・話す人にする・終える・UUID・名前空間・NIP-98 のひな形・札の返事・URL の確かめ）。
  `@/` を使わない。テストは `tests/unit/audioRooms.test.ts`（14 件）
- `src/nostr/audioRooms/rooms.ts`：NDK で部屋・いるを聞く（`useAudioRoomList`・`useAudioRoom`）、作る・話す人にする・終える・チャット・いるを出す（`useRoomPresence`）
- `src/nostr/audioRooms/nestsAuth.ts`：札をもらう（`fetchNestsToken`）
- `src/nostr/audioRooms/transport.ts`：声を運ぶ部品の口（`AudioTransport`・`AudioSession`・`registerAudioTransport`・`getAudioTransport`）
- 画面：`src/app/audio-rooms.tsx`（一覧）・`src/app/audio-room-new.tsx`（作る）・`src/app/audio-room/[naddr].tsx`（部屋の中）、部品は `src/components/audioRooms/RoomParts.tsx`
- メニュー：`menuItems.ts` の「みんなで話す」に「音声ルーム」。`_layout.tsx` に 3 つの画面。英語の辞書は `src/i18n/en/audioRooms.ts`
- `signers.ts` の `WRITTEN_KINDS` に 30312 を足した（部屋の名前・説明に秘密鍵が入っていたら署名しない）

## 決めたこと

- 部屋の一覧・部屋・いるは、ふだんのリレーと Nests のリレー（`NESTS_RELAYS`：relay.snort.social・nos.lol・relay.damus.io・relay.ditto.pub・relay.primal.net）から読み、そこへ書く。
  開発のテスト用リレーのときは、ふだんのリレーだけ。部屋の `relays` タグ（他人が選んだもの）には自動でつながない
- チャットは、ライブ配信のチャット（`liveChat.ts` の `useLiveChat`）をそのまま使う（ふだんのリレーだけを読む。Nests のリレーにしか書かれていないチャットは読めないことがある）
- 声のサーバーとして受け付けるのは `moq.nostrnests.com`・`moq-auth.nostrnests.com` の https だけ（`ALLOWED_AUDIO_HOSTS`）。ほかの部屋は「声のサーバーが使えません」でチャットだけ
- 開いただけでは何もしない（札をもらわない・つながない・いるを出さない）。「入って聞く」で、聞くだけの札（publish: false）をもらう。話す人がマイクを入れたときに、
  話す人の札（publish: true）をもらってつなぎ直す
- いるは、入ったとき・手を挙げた・マイクを変えたときに出す。2 分ごとの出し直しと、出たときの「どの部屋にもいない」は、確認なしで署名できるとき（アプリ内保存・Mac に保存）だけ
  （署名アプリ・ブラウザ拡張で 2 分ごとに確認を出さない）。そのため、Clave などで入った人は 10 分たつと他の人の一覧から消える
- 同じ秒に出し直すと、リレーが前の版を残すことがあるので、いる・部屋の出し直しは前の版より 1 秒以上新しい時刻にする
- 作った人の p タグにも `host` を入れる（Nests は入れないが、NIP-53 は Host を求める）
- iPhone で聞きながら裏に回ったとき：声を運ぶ部品がないので、`UIBackgroundModes` の audio は**足していない**。声を足すときに決める（足すなら、裏で声を流し続けるため。App Store の審査 2.5.4）

## 足したライブラリ

なし（package.json・package-lock.json は変えていない）。README のライセンスの記録も変えていない。

## 権限の変更

なし。iPhone の `NSMicrophoneUsageDescription` は「使いません」の文（`app.config.js` の `UNUSED_PURPOSES`）のまま、Android の `RECORD_AUDIO` は blockedPermissions のまま、
Mac の許可の求め・Info.plist、`vercel.json` の Permissions-Policy（`microphone=()`）もそのまま。CSP の connect-src は前から `https:` を許しているので、moq-auth への fetch は通る。
声を運ぶ部品を足すときに、使う場所の分だけ戻す（iPhone：`UNUSED_PURPOSES` から外して `infoPlist` に本当の説明、Android：blockedPermissions から外して permissions に、
Mac：`desktop/main.js` の `setPermissionRequestHandler` で media の audio だけ・`desktop/package.json` の `extendInfo` に `NSMicrophoneUsageDescription`、Web：`microphone=(self)`）。

## 同じ不具合を作らないための決まり

- 音声ルームの形（タグ・kind）は `model.ts` だけ。他人の部屋は `parseAudioRoom` を通す（題・説明は画面で `cleanName`、image は https、streaming・auth は `isAllowedAudioUrl`）
- 札をもらうのは `fetchNestsToken` だけ。押したとき（入る・マイクを入れる）だけ呼ぶ。部屋の auth が受け付けるホストでなければ送らない
- 声の運び方は `transport.ts` の口を通す。部品を足したら `registerAudioTransport` で登録する。画面から部品を直に呼ばない
- ネイティブの声の部品を足すときは、使うときに require し、入っていない前のビルドでは `getAudioTransport()` が null を返す形にする（10-2 章）
- 自動の確認は `window.__noroshiAudioTransport` にまねを置き、`page.goto` で読み込み直してから使う（init script は読み込んだあとのページに入る）。moq-auth は `page.context().route` でまねる

## 確かめたこと

- `npm run typecheck`・`npm run lint`・`npm run check:i18n`（0 件）・`npm run check:native`・`npm run test:unit`（251 件）・`npm run testflight:check -- --quick`
- `npm run e2e -- --only=音声ルーム`（3 件。一覧・開いただけでは入らない・NIP-98 の札・つなぐ・光る・いる・手を挙げる・話す人になってマイク・チャット・出る、作る・話す人にする・終える・
  声のない版の案内、英語ともちもちの着せ替え）と、メニュー・小さな iPhone の幅の確認（17 件）
- ライブラリを足していないので、Web 版の束ねたファイルの `eval(`・`new Function` は増えていない
- `testflight:check` の --quick なしは流していない（ネイティブの設定を変えていないため）

## 実機で確かめてほしいこと

- iPhone・Android で、メニュー →「音声ルーム」に Nests の部屋が並ぶか（作業環境からは公開リレーにつながらず、テスト用リレーで確かめた）
- 「Nests で開く」で nostrnests.com のその部屋が開くか（`/room/<naddr>` の形はソースから読んだが、開いて確かめていない）
- Noroshi で作った部屋が Nests の一覧に出て、Nests から入れるか（Nests の人がホストとして声を出すのは Nests の側）
- 部屋のチャットが Nests と両方向で見えるか

## ビルドし直しが要ること

なし（JavaScript だけ。EAS Update で届く）。声を運ぶ部品を足すとき（とくにネイティブ）はビルドし直しが要る。
