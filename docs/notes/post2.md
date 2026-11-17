# post2（投稿を作る遊び：合言葉・俳句・語尾・酔っ払いガード・タイプライター音・ルーレット・使い捨て）

前の作業者が「ユニットテストまで通った」ところで止まったものを引き継いで、仕様と照らし合わせ、確認を通して仕上げた。

## 入れたもの

どれも遊び機能で**初期オフ**（`src/lib/play/features.ts` の group "post"）。

| 機能 | フラグ | 入り口 | タグ・しくみ |
| --- | --- | --- | --- |
| 合言葉投稿 | `secretWord` | 投稿画面の札「合言葉」（`compose/play/secretWord.tsx`）、表示は `note/play/secretWord.tsx` | 本文は「🔑 合言葉で読める投稿です（Noroshi）」＋`noroshi-secret:v1:<base64url(塩16|nonce24|暗号文)>`。タグ `["noroshi-secret","v1"]`・`["noroshi-secret-hint",…]`。鍵は @noble/hashes の scryptAsync（N 2^15・r 8・p 1）、封は @noble/ciphers の XChaCha20-Poly1305（AAD に印の文字列）。乱数は randomBytes。合言葉は `secrets` で返し、保存しない。`noThread`。引用・写真付きは選べない／送れない（`lib/play/secretWord.ts`） |
| 俳句モード | `haiku` | 投稿画面の札「俳句」（上五・中七・下五の欄と音の数。漢字・英数字の句は「よみ」の欄） | `["noroshi-verse","5-7-5"]`、本文は 3 行。5-7-5 でなくても送れる（知らせだけ）。表示は短冊（1 文字ずつ縦に並べた列を右から左へ）。音の数え方は `lib/play/haiku.ts`（小書きは数えず、っ・ん・ー は 1） |
| 語尾フィルター | `dialect` | 投稿画面の札「語尾」：口調（関西弁・武士語・お嬢様言葉・ギャル）を選んで「変換する」「元に戻す」 | 置き換えの表は `lib/dialect.ts`（URL・nostr:・lightning:・タグ・メンション・:絵文字:・絵文字は切り分けて変えない）。送るときに勝手に変えない（apply なし） |
| 酔っ払いガード | `drunkGuard` | 札なし（ambient）。送る前に 2 けたの足し算（4 択のシート） | 時間帯は 設定 →「遊び機能」→ 酔っ払いガード（`settings/play/drunkGuard.tsx`、初期 23〜5 時、`opts.ts`）。まちがえた・閉じたら送らず文は残る。判定は `lib/play/drunkGuard.ts` の `inGuardHours`（日をまたぐ・同じ時なら出さない） |
| タイプライター音 | `typeSound` | 札なし（ambient） | 合成音 `key`・`ding`（`scripts/make-sounds.mjs`、`docs/credits.md` に記録）。60ms に 1 回まで（`lib/play/typeSound.ts`）。効果音の設定がオフなら `playSound` が鳴らさない |
| 投稿ルーレット | `draftRoulette` | 下書きの一覧（`app/drafts.tsx`）に「ルーレットで選ぶ」（下書き 2 つ以上） | 選んで投稿画面を開くだけ。続けて同じものを選ばない（`lib/play/roulette.ts`） |
| 使い捨て投稿 | `burner`（`platforms: ["web"]`） | 画面 `/burner`（`lib/play/screens.ts`、オンのときだけメニューの「遊び場」に出る） | `NDKPrivateKeySigner.generate()` で kind 1 に署名（`skipContentTagging`・タグなし）→ `publishFast`（ふだん読むリレーだけ。publishTargets は使い捨ての鍵のリレー一覧を取りに行くので使わない）。鍵は保存しない。送る前に Alert で確かめ、`stopIfSecret`、1 分に 1 回まで（時刻は端末に覚える）。オフ・iPhone・Android では画面が「オフになっています」、`sendBurner` も止める |

決めたこと（迷ったところ）：
- 合言葉と俳句は、どちらも本文を丸ごと作り替えるので同じ group（`post2Body`）にした（一緒には選べない。あとから選んだものが残る）。ほかのまとまりの「本文を包む」札（スクラッチ・手紙など）とは group を合わせていない。まとめ役が group の名前をそろえるなら、ここも合わせる
- scrypt の N は 2^15（仕様の 2^14〜2^15 の重いほう。v1 で決め打ち、変えるときは版を上げる）
- 使い捨て投稿の送り先は、ふだん読むリレー（`relaysFor("general")`）。リレーの運営者には同じ接続から来たとわかることを画面に書いた
- 短冊の紙の色は絵の色として直に書いた（明るい・暗いで 2 色）

## 入れなかったもの・途中のもの

- なし（7 つとも入れた）。合言葉投稿で写真・動画は包まない（Blossom に暗号化して置く形はしていない）

## 同じ不具合を作らないための決まり（CLAUDE.md に書く分）

- 合言葉投稿の暗号は `lib/play/secretWord.ts` だけ（scrypt と XChaCha20-Poly1305 をつなぐだけ。自分で暗号を書かない）。形を変えるときは `SECRET_PREFIX` と `SECRET_VERSION` の版を上げ、`docs/custom-events.md` とユニットテストも直す。他人の文から包んだ文を探すのは `findSecretPayload`（正規表現を使わず前から数える・長さの上限）。開けた本文は部品の中だけに持ち、端末・置き場に置かない
- 本文を丸ごと作り替える札（合言葉・俳句）は同じ group に入れる
- 酔っ払いガードの「閉じた」は ActionSheet に知らせがないので `isSheetOpen` を見張って決めている。ActionSheet に閉じた知らせを足したら、そちらに替える
- 使い捨て投稿は `platforms: ["web"]`。iPhone・Android の入り口を足さない（App Store・Google Play の決まり）。送るときに `ndk.signer` に触らない・送り先を自動で決めない（使い捨ての鍵のリレー一覧を取りに行かない）
- 俳句の短冊（`tanzakuLines`）に向かない本文（4 行以上・長い行・リンク・nostr:・#）はふつうの本文で出す

## 実機で確かめてほしいこと

- iPhone・Android で、合言葉の「開ける」の速さ（scrypt N 2^15 を Hermes の JavaScript で回すので、数秒かかることがある）。遅すぎれば、v2 で N を 2^14 にする
- 短冊の縦書き（句読点・長音・小さなかなの位置）が iPhone・Android で崩れないか。明朝が出るか
- タイプライター音の音色・音量（作業環境では聞けない）
- 酔っ払いガードのシートを後ろの暗い地で閉じたとき、1 秒ほどで「送らない」に決まるか
- 語尾フィルターの変換の出来（関西弁・武士語・お嬢様言葉・ギャル）

## 確かめたこと

- `npm run typecheck`・`npm run lint`・`npm run check:i18n`（訳していない文 0）・`npm run test:unit`（93 件。うち post2 の分 42 件：secretWord 11・haiku 11・dialect 7・drunkGuard 7・ルーレット／打鍵／使い捨て 6）・`npm run check:native`（正規表現 541 個を含む）
- `npm run e2e -- --only='合言葉投稿|俳句モード|語尾フィルター|酔っ払いガード|タイプライター音|投稿ルーレット|使い捨て投稿'`：7 件すべて通った
- 近い確認 `--only='下書き|送信の取り消し|投稿の速さ|俳句モード|合言葉投稿'`：14 件すべて通った
- 俳句の表示の登録を外すと「俳句モード」の確認が失敗することを確かめた
