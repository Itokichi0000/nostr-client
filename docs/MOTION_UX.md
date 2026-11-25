# Noroshi：動きと手ざわり（Motion & Haptics）

## 目指すもの

「けむりのように、ふわっと現れ、指に自然についてきて、静かに落ち着く」。アニメーションがすごいと気づかれるより、
「なんだか触っていて気持ちいい」と感じてもらうことを大事にする。動きは**中身の理解・操作の確信・画面のつながり**のためだけに使い、
ずっと動き続けるもの・スクロールのたびに動くもの・操作を待たせるものは作らない。

1. **Fluidity**：いつもなめらかで、引っかからない
2. **Responsiveness**：押した瞬間に返す（リレーの返事を待ってから動かさない）
3. **Physicality**：押すと沈み、離すとばねで戻る。はらうと指についてくる
4. **Delight**：控えめに、済んだ瞬間だけ気持ちよく

## 動きの決まり（`src/components/motionTokens.ts`）

画面ごとに数を書かない。ここの値を変えれば、全部がそろって変わる。

| 動き | 使うもの | 値 |
| --- | --- | --- |
| Soft Appear（透明からふわっと） | `Enter kind="fade"` | `DURATION.appear` 260ms・`CURVE.out` |
| Gentle Rise（下から浮かぶ） | `Enter kind="rise"` | `DISTANCE.rise` 12px・`SPRING.appear`（Web は `DURATION.rise` 340ms） |
| Soft Press（押すと沈む） | `Squish`・`useSquish`・`RowPress` | `MOTION.press` 0.97・`MOTION.pressIcon` 0.9・`DURATION.press` 90ms |
| Spring Release（離すと戻る） | 同上 | `SPRING.release` |
| Smooth Slide（横に移る） | タブの下線・フィードをはらう | `SPRING.slide`・`DURATION.slide` 260ms |
| Sheet Entrance（下から出る） | `ActionSheet` | `SPRING.sheetIn` |
| Crossfade（入れ替わる） | `Enter kind="fade"`（playKey を替える） | `DURATION.crossfade` 200ms |
| Micro Bounce（済んだら弾む） | `Kick`・`Bump`・`Enter kind="pop"` | `SPRING.pop`・`DURATION.bounce` 280ms |
| Soft Dismiss（縮みながら消える） | `Vanish` | `DURATION.dismiss` 190ms・`DISTANCE.dismissScale` 0.94・`CURVE.in` |
| 順に出す | `staggerDelay(i)` | 45ms ずつ、6 つまで |

部品（`src/components/motion.tsx` からまとめて読める）：

- `Enter`：1 回きりの「出てくる」動き。`playKey` が変わるたびに 1 回動く（null なら動かない）。rise・pop・drop・send・fade
- `Vanish`：1 回きりの「消える」動き。`gone` が true になったら縮みながら薄くなり、終わったら `onGone`（そこで外す）
- `Squish`・`useSquish`・`RowPress`・`usePressGlow`：押す動き
- `Kick`・`FxOnce`（`Flair.tsx`）：数が増えたときに 1 回弾む・揺れる・回る、ハート・光の輪を動くあいだだけ置く
- `Bump`・`Burst`・`Pending`・`SwitchFace`
- `SoftPresence`・`useHeld`（`SoftPresence.tsx`）：出るときは `Enter`、消えるときは `Vanish`。消えるあいだ前の中身（数・文）を持っておく（「先頭へ」ボタン・新しいのろしの札・署名の注意の帯）
- `useLeaving`（`leaving.ts`）・`Ghost`：外したものは、データからはすぐ外し（送らない・数えない）、画面には消え終わるまで残す（添付・スタンプの札・DM の送る前の欄）。
  `Ghost` は 2 フレーム待ってから `Vanish`（Web は、はじめから「消える」形で置くと CSS の transition が動かない）
- `FocusRing`（`TextField.tsx`）：打っているあいだの縁と地を、ふわっと出し入れする。あとに置く入力欄は `position: "relative"`（Web で板が文字を隠さない）
- `Kick kind="shake"`・`markFailed`・`useFailFx`（`reactionFx.ts`）：届かなかった・払えなかったので元に戻ったとき、小さく首を振る（`runAction` の `onFail`）
- `ZapCharge`：Zap を払っているあいだだけ、Zap の画面で ⚡ が脈打つ（一覧の行には置かない）
- `threadEnter.ts`：スレッドの行を動かすかを 1 回だけ決める（開いたときに見えていた行は動かさない・あとから届いた返信だけ順に）

はらう・引く（2026-11-20 に広げた。CLAUDE.md 10-111 章）：

- タブを横にはらう：`FeedSwipe`（`components/home/FeedSwipe.tsx`）と `tabNeighbors(ids, いま, 選ぶ)`。ホーム・通知の種類・プロフィール・バッジ・記事。
  上に名刺などの見出しがある一覧（プロフィール）は `follow={false}`（中身は指についてこず、はらった向きだけ読む）。行が自分で横にはらう一覧（DM の一覧の `SwipeRow`）には付けない（行のほうが先に引き取る）
- 選んだ札を見えるところへ：`useChipScroll(いま)`（`hooks/useChipScroll.ts`）。はらってとなりへ移ったとき、札の列が画面の外のタブを真ん中へすべらせる
- 下から出るメニュー：つまみ・見出しに加えて、項目の一覧もいちばん上までもどしてあれば下へ引いて閉じる（`useSheetDrag` の `bodyHandlers`）
- 知らせ（エラー・ボタンのあるもの）：横にはらって閉じる（`overlay/toastSwipe.ts`）
- 引いて離した指で、行・ボタンを押したことにしない（Web 版はブラウザの click が届くので、`justDragged`・`justSwipedToast` で 400ms 捨てる）
- 行がなくなる・並びが変わる（消した・ミュートした・通報した・ピン留め・一覧から外す・下書きを消す）：`lib/layoutMotion.ts` の `animateNextLayout()` を、
  本人の操作で行が動く直前に呼ぶ（まわりの行がすっと詰まる。iPhone だけ）。FlashList は `registerLayoutList(() => ref.current)` で登録する

はらう・引くの決まり（2026-11-26。`src/lib/gesturePhysics.ts` にそろえた。タブ・DM の行と吹き出し・知らせ・メニュー・写真の全画面・Kemuri）：

- 引き取る：`claims(主な向き, もう片方)`（12px・2 倍。縦横の取り合いのある写真の全画面は 1.6 倍、知らせは 10px・1.5 倍）
- 境目より先・動けない向き：`resist`・`rubberBand`（iOS の端と同じ式。ぴたっと止めない）。ホームのタブのいちばん端は、外へ少しだけ伸びて戻る（そこが端とわかる。触覚なし）
- 離したとき：`commits(距離, 速さ, 境目)`。止まるはずの位置（`projected`）で決める。短く速くはじいても決まり、逆へはじき戻したら境目を越えていても戻す
- 離したあと：戻るばねに `velocity: springVelocity(vx)`、抜けていく動きは `exitDuration(残り, 速さ)` と減速の曲線（指の速さが途切れない）
- 境目の触覚：`armedAt` で 1 回だけ（境目の上でふるえても、10px 手前まで戻るまで鳴らし直さない）。離して決まったとき、まだ鳴らしていなければそこで 1 回
- 新しいはらう動きを足すときも、この 4 つを使う。境目・速さの数を画面ごとに書かない

動かし方：iPhone・Android は React Native の Animated（`useNativeDriver: true`。画面の側のスレッドで動く）、Web は CSS（keyframes・transition）。
Reanimated はジェスチャーに合わせて動かすもの（はらう・引く）と、いつも 1 つしかないもの（下のメニューなど）だけ。

## 手ざわり（`src/lib/feedback.ts`）

| 操作 | 呼ぶもの | 手ごたえ |
| --- | --- | --- |
| タブ・札・スイッチを選ぶ | `feedback.tap()` | Selection |
| いいね・リポスト・ブックマーク・スタンプを付けた／外した | `feedback.pop(on)` | 軽い Impact |
| 長押しが決まった | （自動。`pressableStyleFix.native.ts`） | Medium Impact |
| はらう・引くの境目を越えた | `feedback.snap()` | Selection |
| 投稿・DM を送った（押した瞬間） | `feedback.send()` | 軽い Impact と音 |
| 届いた・済んだ | `feedback.sent()` | Success |
| Zap が払えた | `feedback.zap(sats)` | だんだん強くなって Success |
| できなかった | `feedback.error()` | Error |

同じ瞬間（90ms）に重なったら強いほうだけ。強さは設定（切る・ひかえめ・ふつう・しっかり）。expo-haptics を画面から直に呼ばない。

## 守ること

- 一覧（FlashList）の行に、Reanimated の `useAnimatedStyle`・`useSharedValue`、ずっと続く動き・粒・ぼかし・ぼかした影を置かない。
  行に置けるのは、動かないあいだは何もしない 1 回きりの動き（`Enter`・`Kick`・`FxOnce`・`Vanish`）だけ
- 動かすかどうかは、その行をはじめて出したときに 1 回だけ決める（使い回した行・さかのぼって読んだ行・スクロールで戻った行は動かさない）。
  初回の読み込みで動かすのは先頭の数件（`ENTRANCE.initialRows`）だけ
- 動かすのは `opacity` と `transform`（移る・大きさ）だけ。影・ぼかし・大きさ（幅・高さ）を続けて変えない
- 「視差効果を減らす」の人には動かさない（`useReducedMotion()`。Web は `global.css` でも CSS の動きを止める）。動きがなくても全部わかること
- 動きは見た目だけ。署名・鍵・DM の暗号化・Zap の支払い・送り直しの決まりを変えない。本当に済む前に「済んだ」の動き・手ごたえを出さない
- 画面の切り替え（Expo Router のスタック）は OS の動き・はらって戻る操作のまま。独自の画面遷移を重ねない
- 「新しく届いた」で動かすのは、開いているあいだ（見ているあいだ）に届いたものだけ。通知・DM・スレッドは、開いたときにあったもの・さかのぼって読んだものを動かさない
- 下から出るメニューは、項目を選んで閉じるときはすぐ閉じる（iPhone は閉じ終わるのを待ってから次の操作をするので、動かすと遅れる。Web はフォーカスを取り返す）。背景・✕・戻るで閉じるときだけ、すっと下がる
- 押した操作が動いているあいだ、Playwright（e2e）は止まるのを待ってから押す。送るボタンなど、すぐ押し直すものは大きさを変える動き（pop）にせず、fade で入れ替える
- プロフィールのタブを替えても、名刺の登場の動きを出し直さない（`ProfileIntro`）
- 一覧を先頭へ戻すのは `lib/glideTop.ts` の `glideToTop`（遠ければ先頭から 1 画面ほどまで一気に移ってからすべらせる。
  タブの押し直しは `useScrollToTop` に `{ current: { scrollToTop } }` を渡す）。`scrollToOffset({ offset: 0, animated: true })` を直に書かない
- 一覧の写真の transition は `lib/imageFade.ts` の `imageFade(url)`、読み終わったら `markImageShown(url)`（iPhone の expo-image は
  メモリにある写真も毎回溶かして出すので、戻ってきた行の写真がちらつく。見た写真は二度目からそのまま出す）
- 引っぱって更新の tintColor は `useRefreshTint`（iPhone は引いているあいだ淡い目盛り、更新がはじまったらけむり）
- すばやく押して離しても、沈み・行の塗りは最後まで見せる（`useSquish`・`usePressGlow` が `pressHoldLeft` で、沈みは `MOTION.sinkMs`、
  塗りは `MOTION.minPressMs` だけ待ってから戻す）。押す前の待ち（`unstable_pressDelay`）のあいだに離しても、塗る前に消えない
- はじいて閉じる（下から出るメニュー・知らせ）は、決まった長さでなく、はじいた速さのまま残りを進む長さ（`flingMs`）。戻るばねも離した指の速さ（`velocity`）を引き継ぐ。
  端より先へ引く動きは `rubberBand`（引くほど重くなり、上限より先へは行かない）。Web の戻りの曲線は `cssCurve(CURVE.release)`、長さは `MOTION.releaseMs`（数を直に書かない）

## 確かめ方

- `npm run typecheck`・`npm run lint`・`npm run check:native`（Enter・Vanish・押す動きが Reanimated の部品になっていないか、
  useNativeDriver で動くかも見る）・`npm run e2e`（Web の動きは `watchAnims` で CSS のアニメーションを数える。手ごたえは `window.__noroshiFeel`）
- 重さ：`SOAK_CPU=4 SOAK_STEPS=1 npm run soak:outbox -- --rate=3 --follows=300 --relays=20` で、前の版と比べる
- 実機（iPhone・Android）：高速スクロール・タブの連打・すばやい画面の切り替え・遅い回線・視差効果を減らすのオン／オフ
