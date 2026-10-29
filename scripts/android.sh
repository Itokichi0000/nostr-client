#!/bin/bash
# Noroshi の Android 版を、最新のコードで作り直して入れる・入れ直す（Mac で実行する）。
#   bash scripts/android.sh               … main の最新を取ってきて入れる
#   bash scripts/android.sh <ブランチ>     … そのブランチの最新で入れる
#   bash scripts/android.sh --here        … 手元のコードのまま入れる（取ってこない）
#   --usb … USB でつないだ Android 端末に、この Mac で作って入れる（Android Studio・USB デバッグが要る）
#   --eas … Expo のサーバー（EAS Build）で APK を作る（Android の道具は要らない。15 分ほど。できた URL を端末で開いて入れる）
# どちらも付けないときは、USB でつないだ端末が見つかれば --usb、なければ --eas で作る。
# 上書きで入るので、ログイン・設定はそのまま（同じ署名の鍵で作ったものどうしのとき。--usb と --eas は鍵が違うので、切り替えるときは一度アプリを消す）
# macOS に入っている bash（3.2）で動くように書いている（mapfile・連想配列などは使わない）
set -euo pipefail

# 途中でブランチを切り替えると、このファイル自体が書き換わる（bash は読みながら動くので、続きがおかしくなる）。
# はじめに写しを作って、写しのほうで動かす
if [ -z "${NOROSHI_ANDROID_ROOT:-}" ]; then
  NOROSHI_ANDROID_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
  COPY="$(mktemp "${TMPDIR:-/tmp}/noroshi-android.XXXXXX")"
  cp "$0" "$COPY"
  NOROSHI_ANDROID_ROOT="$NOROSHI_ANDROID_ROOT" exec bash "$COPY" "$@"
fi
trap 'rm -f "$0"' EXIT
cd "$NOROSHI_ANDROID_ROOT"

say() { printf '\n== %s\n' "$*"; }
fail() {
  printf '\n✗ %b\n' "$*" >&2
  exit 1
}

BRANCH=main
FETCH=1
MODE=auto
for a in "$@"; do
  case "$a" in
    --here) FETCH=0 ;;
    --usb) MODE=usb ;;
    --eas) MODE=eas ;;
    -h | --help)
      sed -n '2,10p' "$NOROSHI_ANDROID_ROOT/scripts/android.sh"
      exit 0
      ;;
    -*) fail "知らないオプションです：${a}（--here・--usb・--eas が使えます）" ;;
    *) BRANCH="$a" ;;
  esac
done

command -v node >/dev/null || fail "Node.js が見つかりません。https://nodejs.org から LTS を入れてください"

# Android Studio が入れた SDK（Mac の決まった場所）を使えるようにする
if [ -z "${ANDROID_HOME:-}" ] && [ -d "$HOME/Library/Android/sdk" ]; then
  export ANDROID_HOME="$HOME/Library/Android/sdk"
fi
if [ -n "${ANDROID_HOME:-}" ]; then
  export PATH="$ANDROID_HOME/platform-tools:$PATH"
fi

# ─── 1. コードを取ってくる ─────────────────────────────────
if [ "$FETCH" = 1 ]; then
  say "$BRANCH の最新を取ってきます"
  # npm install が書き換えた package-lock.json などで git が止まらないよう、手元の変更はしまっておく
  if ! git diff --quiet || ! git diff --cached --quiet; then
    git stash push -m "noroshi-android $(date +%F-%H%M)"
    echo "  （手元の変更は git stash にしまいました。戻すときは git stash pop）"
  fi
  git fetch origin "$BRANCH"
  git checkout "$BRANCH"
  git merge --ff-only "origin/$BRANCH" || fail "手元の $BRANCH に、取ってきたものと合わない変更があります。git status で確かめてください"
fi
BUILD="$(git rev-parse --short HEAD)"
echo "  コード：$(git log -1 --format='%h %s')"

say "部品を入れます（npm install）"
npm install

# ─── 2. USB でつないだ端末をさがす ───────────────────────────
SERIAL=""
if command -v adb >/dev/null 2>&1; then
  # 「device」と出ているもの（「unauthorized」は、端末で USB デバッグを許可していない）
  SERIAL="$(adb devices | awk 'NR > 1 && $2 == "device" { print $1; exit }')"
  if [ -z "$SERIAL" ] && adb devices | awk 'NR > 1 && $2 == "unauthorized"' | grep -q .; then
    echo "  端末は見えていますが、USB デバッグがまだ許可されていません（端末に出た「USB デバッグを許可しますか？」で「許可」）"
  fi
fi
if [ "$MODE" = auto ]; then
  if [ -n "$SERIAL" ]; then MODE=usb; else MODE=eas; fi
fi

# ─── 3a. この Mac で作って、USB の端末に入れる ──────────────────
if [ "$MODE" = usb ]; then
  [ -n "${ANDROID_HOME:-}" ] || fail "Android の SDK が見つかりません。Android Studio を入れて一度開き、案内に従って SDK を入れてから、もう一度実行してください\n  （Android の道具を入れずに作るときは：bash scripts/android.sh --eas）"
  [ -n "$SERIAL" ] || fail "USB でつないだ Android 端末が見つかりません。次を確かめてから、もう一度実行してください：
  - 端末の「設定 → デバイス情報」の「ビルド番号」を 7 回押して、開発者向けオプションを出す
  - 「開発者向けオプション → USB デバッグ」をオンにして、USB ケーブルで Mac につなぐ
  - 端末に「USB デバッグを許可しますか？」と出たら「許可」
  （端末をつながずに作るときは：bash scripts/android.sh --eas）"
  echo "  端末：$(adb -s "$SERIAL" shell getprop ro.product.model 2>/dev/null | tr -d '\r') （$SERIAL）"

  say "Android のプロジェクトを作り直します（expo prebuild）"
  npx expo prebuild --platform android --clean

  say "作って端末に入れます（はじめては 10 分ほどかかります）"
  # 設定 → アプリの情報 の「build」に出す番号。--device は 1 台ならその端末、何台かつないでいれば選ぶ画面を出す
  if ! EXPO_PUBLIC_BUILD_ID="$BUILD" npx expo run:android --device --variant release; then
    fail "作る・入れるのに失敗しました。よくある原因：
  - Java が古い・ない：Android Studio に入っている Java を使う
      export JAVA_HOME=\"/Applications/Android Studio.app/Contents/jbr/Contents/Home\"
  - 前に EAS で作った版が入っている（署名の鍵が違う）：端末から Noroshi を一度消してから、もう一度
  - パッケージ名がほかのアプリとぶつかる：.env に ANDROID_PACKAGE=com.自分の名前.noroshi と書く"
  fi
  echo
  echo "✓ 入れました。設定 → アプリの情報 の build が $BUILD で始まっていれば最新です"
  exit 0
fi

# ─── 3b. Expo のサーバー（EAS Build）で APK を作る ───────────────
say "Expo のサーバーで APK を作ります（EAS Build、15 分ほど）"
if grep -q '"com.example.satsosnostr"' app.json && [ -z "${ANDROID_PACKAGE:-}" ]; then
  echo "  ！ app.json の android.package が仮の com.example.satsosnostr のままです（EAS には .env が送られないので、変えるなら app.json を直す）"
fi
npx eas-cli@latest whoami >/dev/null 2>&1 || {
  echo "  Expo にログインします"
  npx eas-cli@latest login
}
# はじめては「Android の署名の鍵を作りますか？」と聞かれるので「はい」（EAS が鍵を覚えておき、次からも同じ鍵で作る）
npx eas-cli@latest build --platform android --profile android-apk
echo
echo "✓ できました。上に出た URL（または QR コード）を Android 端末で開いて APK を落とし、開いて入れてください"
echo "  上書きで入るので、ログイン・設定はそのままです。設定 → アプリの情報 の build が $BUILD で始まっていれば最新です"
