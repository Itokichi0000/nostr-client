#!/bin/bash
# Noroshi を、この Mac につないだ iPhone に入れる・入れ直す（Mac で実行する）。
#   bash scripts/iphone.sh               … main の最新を取ってきて入れる
#   bash scripts/iphone.sh <ブランチ>     … そのブランチの最新で入れる
#   bash scripts/iphone.sh --here        … 手元のコードのまま入れる（取ってこない）
#   --no-push … .env に通知サーバーの URL があっても、プッシュ通知の権限を外して作る（無料の Apple ID のとき）
#   --dev     … 開発用で入れる（Mac で npx expo start を動かしているあいだだけ開ける。ふだんは付けない）
# 無料の Apple ID で入れたアプリは 7 日で開けなくなる。そのときはもう一度これを実行する（上書きなので、ログイン・設定はそのまま）
# macOS に入っている bash（3.2）で動くように書いている（mapfile・連想配列などは使わない）
set -euo pipefail

# 途中でブランチを切り替えると、このファイル自体が書き換わる（bash は読みながら動くので、続きがおかしくなる）。
# はじめに写しを作って、写しのほうで動かす
if [ -z "${NOROSHI_IPHONE_ROOT:-}" ]; then
  NOROSHI_IPHONE_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
  COPY="$(mktemp "${TMPDIR:-/tmp}/noroshi-iphone.XXXXXX")"
  cp "$0" "$COPY"
  NOROSHI_IPHONE_ROOT="$NOROSHI_IPHONE_ROOT" exec bash "$COPY" "$@"
fi
trap 'rm -f "$0"' EXIT
cd "$NOROSHI_IPHONE_ROOT"

say() { printf '\n== %s\n' "$*"; }
fail() {
  printf '\n✗ %b\n' "$*" >&2
  exit 1
}

BRANCH=main
FETCH=1
[ -n "${NOROSHI_UPDATED:-}" ] && FETCH=0
CONFIG=Release
NOPUSH=0
for a in "$@"; do
  case "$a" in
    --here) FETCH=0 ;;
    --no-push) NOPUSH=1 ;;
    --dev) CONFIG=Debug ;;
    -h | --help)
      sed -n '2,9p' "$NOROSHI_IPHONE_ROOT/scripts/iphone.sh"
      exit 0
      ;;
    -*) fail "知らないオプションです：${a}（--here・--no-push・--dev が使えます）" ;;
    *) BRANCH="$a" ;;
  esac
done

# ─── 1. Mac の準備ができているか ───────────────────────────
say "Mac の準備を確かめます"
[ "$(uname)" = Darwin ] || fail "Mac で実行してください"
xcodebuild -version >/dev/null 2>&1 || fail "Xcode が見つかりません。\n  App Store で Xcode を入れて一度開き、出てくる追加のコンポーネント（iOS）を入れてから、もう一度実行してください"
case "$(xcode-select -p 2>/dev/null)" in
  *CommandLineTools*) fail "使う Xcode が「Command Line Tools」になっています。次を実行してから、もう一度：\n  sudo xcode-select -s /Applications/Xcode.app" ;;
esac
command -v node >/dev/null || fail "Node.js が見つかりません。https://nodejs.org から LTS を入れてください"
command -v pod >/dev/null || fail "CocoaPods が見つかりません。次で入れてから、もう一度：\n  brew install cocoapods\n（Homebrew がなければ、先に https://brew.sh の 1 行を実行）"
if ! security find-identity -v -p codesigning 2>/dev/null | grep -q "Apple Development"; then
  fail "アプリに署名する証明書がまだありません。次の手順のあと、もう一度実行してください：
  1. Xcode を開き、メニューの「Xcode → Settings…」→「Accounts」
  2. 左下の「＋」→「Apple ID」で自分の Apple ID を追加（「(Personal Team)」と出れば OK）
  3. その Apple ID を選んで「Manage Certificates…」→ 左下の「＋」→「Apple Development」"
fi
echo "  Xcode：$(xcodebuild -version | head -1) / Node.js：$(node -v) / CocoaPods：$(pod --version)"

# つないでいる iPhone の一覧を読む小さなプログラム（ブランチを切り替える前に写しておく）
PARSER_DIR="$(mktemp -d "${TMPDIR:-/tmp}/noroshi-iphone.XXXXXX")"
PARSER="$PARSER_DIR/iphone-devices.mjs"
cp scripts/iphone-devices.mjs "$PARSER"
trap 'rm -f "$0"; rm -rf "$PARSER_DIR"' EXIT

# ─── 2. コードを取ってくる ─────────────────────────────────
if [ "$FETCH" = 1 ]; then
  say "$BRANCH の最新を取ってきます"
  # npm install が書き換えた package-lock.json などで git が止まらないよう、手元の変更はしまっておく
  if ! git diff --quiet || ! git diff --cached --quiet; then
    git stash push -m "noroshi-iphone $(date +%F-%H%M)"
    echo "  （手元の変更は git stash にしまいました。戻すときは git stash pop）"
  fi
  git fetch origin "$BRANCH"
  git checkout "$BRANCH"
  git merge --ff-only "origin/$BRANCH" || fail "手元の $BRANCH に、取ってきたものと合わない変更があります。git status で確かめてください"
  # このスクリプト自体が新しくなっていたら、いま動いている古い写しはやめて、新しいほうで最初からやり直す
  # （やり直すほうは取ってこない。古いまま続けると、直した不具合がそのまま出る）
  if ! cmp -s "$0" "$NOROSHI_IPHONE_ROOT/scripts/iphone.sh"; then
    echo "  このスクリプトが新しくなったので、新しいほうでやり直します"
    COPY="$(mktemp "${TMPDIR:-/tmp}/noroshi-iphone.XXXXXX")"
    cp "$NOROSHI_IPHONE_ROOT/scripts/iphone.sh" "$COPY"
    rm -f "$0"
    NOROSHI_UPDATED=1 NOROSHI_IPHONE_ROOT="$NOROSHI_IPHONE_ROOT" exec bash "$COPY" "$@"
  fi
fi
BUILD="$(git rev-parse --short HEAD)"
echo "  コード：$(git log -1 --format='%h %s')"

say "部品を入れます（npm install）"
npm install

# ─── 3. つないでいる iPhone をさがす ─────────────────────────
say "つないでいる iPhone をさがします"
DEVICES=""
LIST="$(mktemp "${TMPDIR:-/tmp}/noroshi-devices.XXXXXX")"
if xcrun devicectl list devices --json-output "$LIST" >/dev/null 2>&1; then
  # 1 行に 1 台：「UDID<TAB>名前<TAB>つなぎ方」。使えない（つながっていない・ペアリングしていない）ものは除く
  DEVICES="$(node "$PARSER" "$LIST")"
fi
rm -f "$LIST"
if [ -z "$DEVICES" ]; then
  fail "iPhone が見つかりません。次を確かめてから、もう一度実行してください：
  - iPhone を USB ケーブルで Mac につなぎ、ロックを外しておく
  - iPhone に「このコンピュータを信頼しますか？」と出たら「信頼」
  - iPhone の「設定 → プライバシーとセキュリティ → デベロッパモード」をオンにして再起動
    （項目がないときは、Xcode の「Window → Devices and Simulators」で iPhone を一度選ぶと出てきます）"
fi
COUNT="$(printf '%s\n' "$DEVICES" | grep -c .)"
if [ "$COUNT" = 1 ]; then
  CHOICE="$DEVICES"
else
  echo "  iPhone が $COUNT 台あります。入れる iPhone の番号を選んでください："
  OLDIFS="$IFS"
  IFS=$'\n'
  # shellcheck disable=SC2086
  select CHOICE in $DEVICES; do [ -n "${CHOICE:-}" ] && break; done
  IFS="$OLDIFS"
fi
UDID="$(printf '%s' "$CHOICE" | cut -f1)"
NAME="$(printf '%s' "$CHOICE" | cut -f2)"
echo "  入れる先：${NAME}（${UDID}）"

# ─── 4. 通知（プッシュ）の権限 ──────────────────────────────
# 無料の Apple ID（個人チーム）では、プッシュ通知の権限つきのアプリは入れられない。
# 通知サーバーの URL（EXPO_PUBLIC_NOTIFY_SERVER_URL）がないときは、app.config.js が権限を外して作る
if [ "$NOPUSH" = 1 ]; then
  export EXPO_PUBLIC_NOTIFY_SERVER_URL=""
  echo "  プッシュ通知の権限を外して作ります（通知は ntfy で受け取る）"
elif [ -f .env ] && grep -Eq '^EXPO_PUBLIC_NOTIFY_SERVER_URL=.+' .env; then
  echo "  .env に通知サーバーの URL があるので、プッシュ通知の権限つきで作ります。"
  echo "  無料の Apple ID で失敗したら、--no-push を付けてもう一度実行してください"
fi

# ─── 4-2. アプリの ID（Bundle ID） ───────────────────────────
# app.json の Bundle ID（com.itokichi.noroshi）は TestFlight で配る版のもの。無料の Apple ID（個人チーム）で一度でも使うと、
# あとで Apple Developer Program のチームで「使えない」と言われることがあるので、ここでは前から使ってきた ID で入れる。
# .env に IOS_BUNDLE_ID があればそれを使う（app.config.js が読む）
if [ -z "${IOS_BUNDLE_ID:-}" ] && ! { [ -f .env ] && grep -Eq '^IOS_BUNDLE_ID=.+' .env; }; then
  export IOS_BUNDLE_ID="com.example.satsosnostr"
fi
echo "  アプリの ID：${IOS_BUNDLE_ID:-$(grep -E '^IOS_BUNDLE_ID=' .env | tail -1 | cut -d= -f2-)}"

# ─── 5. 作って入れる ───────────────────────────────────────
say "iOS のプロジェクトを作り直します（expo prebuild）"
# CocoaPods は自分で入れる（expo prebuild に任せると、CocoaPods の CDN が時間切れになっても先へ進み、
# あとの expo run:ios が「Installing CocoaPods...」のまま止まって見えるため）
npx expo prebuild --platform ios --clean --no-install

say "ネイティブの部品を入れます（pod install）"
PODS_OK=0
for TRY in 1 2 3; do
  if (cd ios && pod install); then
    PODS_OK=1
    break
  fi
  if [ "$TRY" -lt 3 ]; then
    echo "  pod install に失敗しました（${TRY} 回目）。CocoaPods のサーバーが混んでいることが多いので、$((TRY * 15)) 秒待ってもう一度"
    sleep $((TRY * 15))
  fi
done
if [ "$PODS_OK" != 1 ]; then
  fail "ネイティブの部品（CocoaPods）を取ってこられませんでした。
  上に「CDN: trunk URL couldn't be downloaded」「Timeout was reached」と出ていれば、CocoaPods のサーバーにつながっていません。
  少し時間をおくか、回線（Wi-Fi・テザリング）を替えて、もう一度実行してください。
  何度やっても同じときは、次を実行してから、もう一度：
    pod repo remove trunk
    pod setup"
fi

# どのコードから作ったかを、アプリの 設定 → アプリの情報 の「build」に出す（更新できたかを見分けるため。Mac アプリと同じ形）
DIRTY=""
git status --porcelain -- src app.json | grep -q . && DIRTY="+手元の変更"
export EXPO_PUBLIC_BUILD_ID="$BUILD$DIRTY · $(date '+%Y-%m-%d %H:%M')"

say "作って $NAME に入れます（初回は 10 分ほどかかります）"
echo "  作り始めと入れ終わりに、iPhone のロックが外れている必要があります。"
echo "  待つあいだだけ「設定 → 画面表示と明るさ → 自動ロック」を「なし」にしておくと確実です（終わったら戻してください）"
# 普段使いの版（Release）はアプリの中にプログラムが入るので、Metro（開発用のサーバー）は動かさない。
# 動かすと、入れ終わったあともログが流れ続けて終わらず、Ctrl+C で止めると「入れられませんでした」に見えていた
RUN_OPTS=""
if [ "$CONFIG" = Release ]; then
  RUN_OPTS="--no-bundler"
else
  echo "  開発用なので、入れ終わったあとも Metro が動き続けます。終えるときは Ctrl+C"
fi
LOG="$(mktemp "${TMPDIR:-/tmp}/noroshi-ios-build.XXXXXX")"
# shellcheck disable=SC2086
if npx expo run:ios --device "$UDID" --configuration "$CONFIG" $RUN_OPTS 2>&1 | tee "$LOG"; then
  :
elif grep -Eqi "Cannot launch .* because the device is locked" "$LOG"; then
  # 入れ終わったあと、開くところだけで止まった（作っているあいだに iPhone が自動でロックした）。入ってはいる
  rm -f "$LOG"
  say "入れました。開くときに iPhone がロックされていたので、自動では開けませんでした"
  echo "  ホーム画面の Noroshi を開いてください（もう一度このスクリプトを実行する必要はありません）"
  echo "  次からは、作っているあいだだけ「設定 → 画面表示と明るさ → 自動ロック」を「なし」にしておくと、最後まで自動で進みます"
  exit 0
elif grep -Eqi "has not been explicitly trusted|invalid code signature" "$LOG"; then
  # 入れ終わったあと、開くところだけで止まった（無料の Apple ID で初めて入れたとき）。入ってはいる
  rm -f "$LOG"
  say "入れました。ただ、iPhone がまだこの Apple ID を信頼していないので、開けませんでした"
  echo "  iPhone の「設定 → 一般 → VPN とデバイス管理」→ 自分の Apple ID →「信頼」を押してから、"
  echo "  ホーム画面の Noroshi を開いてください（もう一度このスクリプトを実行する必要はありません）"
  exit 0
else
  hint=""
  if grep -Eqi "Failed to register bundle identifier|is not available|cannot be registered" "$LOG"; then
    hint="アプリの ID（Bundle ID）がほかの人と重なっています。.env に次の 1 行を足して、もう一度実行してください：
  IOS_BUNDLE_ID=com.$(whoami | tr -cd 'a-zA-Z0-9').noroshi.dev
  （ID を変えると別のアプリとして入ります。前のアプリは消してかまいません）"
  elif grep -Eqi "Push Notifications|aps-environment" "$LOG"; then
    hint="無料の Apple ID ではプッシュ通知の権限つきのアプリは入れられません。次で入れ直してください：
  bash scripts/iphone.sh --no-push"
  elif grep -Eqi "maximum number of apps|limit on the number of apps" "$LOG"; then
    hint="無料の Apple ID で入れられるアプリは 3 つまでです。iPhone から、Xcode で入れたほかのアプリを消してから、もう一度実行してください"
  elif grep -Eqi "Timed out waiting for all destinations" "$LOG"; then
    # この知らせの中にも「Developer Mode」の文があるので、デベロッパモードより先に見る
    hint="iPhone が見つかりませんでした（ケーブルでつないでいないか、ロックがかかっている）。次を確かめてから、もう一度実行してください：
  1. iPhone を Mac にケーブルでつなぎ、ロックを外したままにする（「このコンピュータを信頼しますか？」が出たら「信頼」）
  2. 「設定 → プライバシーとセキュリティ → デベロッパモード」がオンになっている
  3. それでも出るときは、Xcode の「Window → Devices and Simulators」を開き、左の一覧で iPhone を選んで、準備が終わるまで待つ"
  elif grep -Eqi "Developer Mode" "$LOG"; then
    hint="iPhone の「設定 → プライバシーとセキュリティ → デベロッパモード」をオンにして再起動してから、もう一度実行してください"
  elif grep -Eqi "No code signing certificates|Signing requires a development team|No profiles for" "$LOG"; then
    hint="署名の設定が足りません。Xcode の「Settings → Accounts」で Apple ID を選び、「Manage Certificates…」→「＋」→「Apple Development」を作ってから、もう一度実行してください"
  elif grep -Eqi "locked|passcode" "$LOG"; then
    hint="iPhone のロックを外してから、もう一度実行してください"
  fi
  rm -f "$LOG"
  fail "入れられませんでした。${hint:+
$hint}
  （上の英語のメッセージは docs/development.md の「うまくいかないとき」の表にも載っています）"
fi
if grep -Eqi "untrusted|has not been explicitly trusted|invalid code signature" "$LOG"; then
  echo
  echo "  ※ iPhone で開けないときは「設定 → 一般 → VPN とデバイス管理」→ 自分の Apple ID →「信頼」"
fi
rm -f "$LOG"

say "入れました"
echo "  - $NAME のホーム画面の Noroshi を開いてください"
echo "  - 「信頼されていないデベロッパ」と出たら：設定 → 一般 → VPN とデバイス管理 → 自分の Apple ID →「信頼」"
echo "  - 設定 → アプリの情報 の build が $BUILD で始まっていれば最新です"
if [ "$CONFIG" = Release ]; then
  echo "  - 無料の Apple ID のときは 7 日で開けなくなります。そのときはもう一度：bash scripts/iphone.sh"
else
  echo "  - 開発用で入れたので、Mac で npx expo start を動かしているあいだだけ開けます"
fi
