# 遊び機能の作り方（開発メモ）

`docs/roadmap.md` の機能（フェーズ 2〜10）を足すときの決まりと、つなぎ込む場所。CLAUDE.md の決まり（10 章）はそのまま効く。
ここは「どこに何を足すか」の早見表。

## 0. 作業者（まとめて同時に作るとき）へ

- 計画は本人が承認済み（「最後まで実装して」）。**止まって質問しない**。迷ったら、互換性と安全を先に置いた「おすすめ」で進め、決めたことを報告に書く
- 作業の場所は、渡された git の worktree。はじめに `[ -d node_modules ] || cp -al /home/user/nostr-client/node_modules ./node_modules`（ハードリンクの写し。`npm install` はしない）
- 触ってよいもの：自分の機能のファイル、下の 2 章の登録の場所、`src/lib/play/features.ts`・`src/nostr/customEvents.ts`・`docs/custom-events.md`・`scripts/e2e/run.mjs`（決まった場所への追記）、自分の辞書（`src/i18n/en/play<Name>.ts`）、`tests/unit/`
- 触らないもの：`CLAUDE.md`・`HISTORY.md`・`README.md`・`docs/roadmap.md`・`package.json`（ライブラリを足さない）・`app.json`・`app.config.js`。書きたいことは `docs/notes/<まとまり>.md` に（5 章の形）
- ほかの作業者と同じファイルを触ることがある。足すのは決まった場所に少ない行で。整形し直さない（prettier を当てない）
- 自動の確認は、渡された `E2E_PORT_OFFSET` と `TMPDIR` を付けて動かす（同じ機械でほかの人も動かしている）。テスト用リレーを止めるのに `pkill -f dev-relay` を使わない
- 終わったら、worktree の中で `git add -A && git commit`（メッセージは日本語。最後に下の 2 行）。push・PR はしない

```
Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01LWYKYZvorH4Us8S5J8gUQN
```

- 最後の返事は短く：入れた機能・入れなかった機能とわけ・通した確認（コマンドと件数）・コミットの id。くわしくは `docs/notes/` に

## 1. 1 つの機能に要るもの

| もの | 場所 |
| --- | --- |
| 機能フラグ | `src/lib/play/features.ts` の `PLAY_FEATURES` に 1 行（`// ↓ ここに足す` の上ではなく、配列のいちばん下に足す）。初期オンは「便利な機能・軽い演出」だけ。重い演出・表示モード・だれかに何かを知らせるものは初期オフ |
| 読む | 画面の部品は `usePlay("id")`、部品の外は `isPlayOn("id")`、一覧で何個も見るときは `usePlayCheck()` |
| 細かい設定（時間帯・音の種類など） | 値は `src/lib/play/opts.ts`（`usePlayOpt(id, key, 初期値)`・`setPlayOpt`）。設定の画面に出す部品は `src/components/settings/play/` に作って `registerPlayDetail(id, 部品)`、`index.ts` に import を 1 行 |
| 英語の訳 | **自分のまとまりの辞書**（`src/i18n/en/play<Name>.ts` を作り、`src/i18n/en/index.ts` に登録）。`npm run check:i18n` を 0 に。`t(変数)` で出す文（features.ts の label・desc など）は手で足す |
| 設定の検索の言葉 | `src/components/settings/SettingsSearch.tsx` の `SETTING_KEYWORDS.play` に機能の名前を足す |
| 独自の kind・タグ | 先に既存の NIP でできないか調べる。名前は `src/nostr/customEvents.ts`、形は `docs/custom-events.md`（`npm run test:unit` が書き忘れを落とす）。タグは `noroshi-` で始める |
| 端末に覚えるもの | アカウントごとのものは `src/nostr/forgetAccount.ts` に消す行を足す |
| ユニットテスト | 決定的な計算・エンコード／デコード・タグの組み立ては、部品を持たないファイル（`@/` の値・react-native を import しない）に分けて `tests/unit/<名前>.test.ts`（`npm run test:unit`） |
| 自動の確認 | `scripts/e2e/run.mjs` の「↑ ここより上に足す（遊び機能の確認）」のすぐ上。`open(me, { play: { id: true } })` でオンにして開ける |
| 報告 | `docs/notes/<まとまり>.md`（下の 5 章の形） |

## 2. つなぎ込む場所（直に書き換えず、登録する）

| やりたいこと | 登録するところ |
| --- | --- |
| 投稿画面に札を足す（独自のタグを付ける・打てる文字をしぼる・送る前に確かめる・打つ音） | `src/components/compose/play/`：1 機能 1 ファイルで `registerComposePlay({...})`、`index.ts` に import。型と説明は `registry.ts` |
| 独自の印の付いた投稿を、遊びの形で出す（本文を包む・札を足す） | `src/components/note/play/`：`registerNotePlay({ id, flag, match, Wrap, Badge })`、`index.ts` に import |
| プロフィールにカードを足す | `src/components/profile/play/`：`registerProfileCard({ id, flag, order, mine, Card })`、`index.ts` に import |
| 表示モード（タイムラインの別の見た目） | `src/components/modes/<名前>/`：`registerViewMode({ id, label, icon, play, Component })`、`src/components/modes/index.ts` に import。部品は `NoteFeed` を受け取って描くだけ（`registry.ts` の決まり） |
| 新しい画面 | `src/app/<名前>.tsx`（`ScreenFrame`・`Window` を使う）。メニューには `src/lib/play/screens.ts` に 1 行（その機能がオンのときだけ「遊び場」に出る）。画面の側でも、オフなら読み込まずに「オフになっています」（`src/app/shorts.tsx` が見本） |
| 全画面の演出 | `playFx({ kind, at, strength, emoji, sound })`（`src/components/fx/fxBus.ts`）。粒の種類を足すなら `particles.ts` とユニットテスト。**本当に起きたあと**（届いた・払えた）にだけ出す |
| 効果音 | `scripts/make-sounds.mjs`（合成音）→ `src/lib/feedback.ts` の `SOURCES` → `docs/credits.md` |
| 外部データ（ブロック高・価格） | `src/lib/chain.ts` の `useChainWatch(何を, オンか)`・`useChain`。自分で fetch しない |
| 端末内の統計 | `src/lib/localStats.ts`（`useLocalStats`）と `statsMath.ts` |

上の登録の場所にないつなぎ込み（ホームの一覧に行を差し込む、など）が要るときは、その画面を小さく直してよい。ただし、
ほかの人も同じファイルを触っているので、**足すのは 1 か所・少ない行で**（大きく並べ替えない・整形し直さない）。

## 3. 守ること（よく踏むもの）

- 画面の文は `t("日本語")`。色は着せ替えのトークン（`bg-panel`・`text-fg`・`useTheme().colors`・`useSkin()`）。色を直に書かない（絵の色は別）
- 一覧の行に、ずっと動くもの・Reanimated の `useAnimatedStyle` を置かない。押したときの動きは `Squish`・`RowPress`、1 回きりは `Enter`・`Kick`・`FxOnce`
- Web でずっと動くものは CSS（`StyleSheet.create` の animationKeyframes か `element.animate`）。ほかの画面を開いているあいだ・アプリが裏では止める
- 署名して送るのは `publishFast`・`signEvent`（`src/nostr/signers.ts`・`actions.ts`）。置き換え型は `signAndPublishReplaceable`、土台は `fetchLatestOwn`
- 人の名前・アイコンと一緒に出す・土台にする・返信先にする前に `verified(event)`。数えるだけの購読は `skipVerification`・`dontSaveToCache`
- 人が書いた文を送る前に `stopIfSecret(...)`。新しく人が文を書く kind は `signers.ts` の `WRITTEN_KINDS` に
- 「だれが何を見たか」「どこにいるか」「いまいる」が人にわかるものは**初期オフ・本人が選んだときだけ**。送るときは、できるだけ NIP-59 のギフトラップで相手にだけ
- 削除（NIP-09）は「リレーによっては残ることがあります」と書く
- お金が動くものは、必ず確かめを挟む。払い方（`sendZap`・`lnPay`）を作り直さない
- `new URL`・`AbortSignal.timeout`・`redirect: "error"` を使わない（`lib/urlParts.ts`・`lib/safeFetch.ts`）。外へは https の公開の場所・時間と大きさの上限つき
- 他人が書いた文字列に当てる正規表現は、量指定子に上限を付ける。`npm run check:native` が見る
- ネイティブの部品・ライブラリを足さない（足す必要があれば、作らずに報告に書く）
- 下から出るメニューは `openSheet`、知らせは `toast`、確かめは `Alert`（`@/lib/alert`）、外のリンクは `openUrl`

## 4. 確かめ方

```sh
npm run typecheck && npm run lint && npm run check:i18n && npm run test:unit
npm run check:native          # 正規表現・iPhone の部品の作り
CHROMIUM_PATH=/opt/pw-browsers/chromium npm run e2e -- --only='<自分の確認の名前の一部>'
```

- 何人もが同じ機械で同時に動かすときは `E2E_PORT_OFFSET=<100 の倍数>` と短い `TMPDIR`（`/tmp/n<数>`）を付ける
- 全体の確認（30 分ほど）は、まとめ役が流す。自分の確認と、触った画面に近い確認（`--only='投稿|返信'` など）を通す
- 足した確認は、機能を外すと失敗すること（意味のある確認であること）を 1 つは確かめる

## 5. 報告（`docs/notes/<まとまり>.md`）

```md
# <まとまりの名前>
## 入れたもの（機能ごとに：フラグの id・初期値・入り口・使った NIP／独自のタグ）
## 入れなかったもの・途中のもの（わけ）
## 同じ不具合を作らないための決まり（CLAUDE.md に書く分）
## 実機で確かめてほしいこと
## 確かめたこと（通したコマンドと件数）
```
