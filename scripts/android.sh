#!/bin/bash
# Noroshi を、この Mac に USB でつないだ Android に入れる・入れ直す（Mac で実行する）。
#   bash scripts/android.sh               … main の最新を取ってきて入れる
#   bash scripts/android.sh <ブランチ>     … そのブランチの最新で入れる
#   bash scripts/android.sh --here        … 手元のコードのまま入れる（取ってこない）
#   --dev … 開発用で入れる（Mac で npx expo start を動かしているあいだだけ開ける。ふだんは付けない）
# 上書きで入るので、ログイン・設定はそのまま。iPhone のような 7 日の期限はない
# 要るもの：Android Studio（Android SDK と Java が一緒に入る）と、Android の「USB デバッグ」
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
[ -n "${NOROSHI_UPDATED:-}" ] && FETCH=0
VARIANT=release
for a in "$@"; do
  case "$a" in
    --here) FETCH=0 ;;
    --dev) VARIANT=debug ;;
    -h | --help)
      sed -n '2,9p' "$NOROSHI_ANDROID_ROOT/scripts/android.sh"
      exit 0
      ;;
    -*) fail "知らないオプションです：${a}（--here・--dev が使えます）" ;;
    *) BRANCH="$a" ;;
  esac
done

# ─── 1. Mac の準備ができているか ───────────────────────────
say "Mac の準備を確かめます"
[ "$(uname)" = Darwin ] || fail "Mac で実行してください"
command -v node >/dev/null || fail "Node.js が見つかりません。https://nodejs.org から LTS を入れてください"

# Android SDK は、Android Studio を初めて開いたときの案内（Setup Wizard）で入る
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
if [ ! -d "$SDK" ]; then
  fail "Android SDK が見つかりません（${SDK}）。次の手順のあと、もう一度実行してください：
  1. https://developer.android.com/studio から Android Studio を入れて開く
  2. 最初の案内（Setup Wizard）を「Standard」のまま進め、ライセンスに同意して Android SDK を入れる
  （SDK をほかの場所に入れたときは、ANDROID_HOME にその場所を入れて実行する）"
fi
# ANDROID_SDK_ROOT がちがう場所を指していると、Gradle が「SDK の場所が 2 つある」で止まる
export ANDROID_HOME="$SDK"
unset ANDROID_SDK_ROOT
ADB="$SDK/platform-tools/adb"
if [ ! -x "$ADB" ]; then
  fail "adb（Android SDK Platform-Tools）が見つかりません。Android Studio の「Settings… → Languages & Frameworks → Android SDK」→「SDK Tools」で「Android SDK Platform-Tools」にチェックを入れて「Apply」を押してから、もう一度実行してください"
fi
# 足りない部品（NDK・CMake など）は Gradle が取ってくるが、ライセンスに同意していないと取れない
if [ ! -f "$SDK/licenses/android-sdk-license" ]; then
  fail "Android SDK のライセンスにまだ同意していません。Android Studio の「Settings… → Languages & Frameworks → Android SDK」→「SDK Platforms」で「API Level 36」にチェックを入れて「Apply」を押し、出てくるライセンスに「Accept」してから、もう一度実行してください"
fi

# Java は 17〜21。22 からの Java は、ネイティブの部品（react-native-worklets・screens など）の CMake の準備で
# 「A restricted method in java.lang.System has been called」と出て止まる。Android Studio に入っている Java（jbr）は
# 新しい Android Studio では 25 なので、17〜21 のものを先に探す
java_major() {
  "$1/bin/java" -version 2>&1 | awk -F'"' '/version/ { split($2, v, "."); print (v[1] == "1" ? v[2] : v[1]); exit }'
}
BREW=""
for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && BREW="$b" && break; done
find_jdk() {
  JDK=""
  for c in "${JAVA_HOME:-}" \
    "$(/usr/libexec/java_home -v 21 2>/dev/null || true)" \
    "$(/usr/libexec/java_home -v 17 2>/dev/null || true)" \
    /opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home \
    /usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home \
    /opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
    /usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
    "/Applications/Android Studio.app/Contents/jbr/Contents/Home" \
    "$HOME/Applications/Android Studio.app/Contents/jbr/Contents/Home"; do
    [ -n "$c" ] && [ -x "$c/bin/java" ] || continue
    m="$(java_major "$c" || true)"
    case "$m" in "" | *[!0-9]*) continue ;; esac
    if [ "$m" -ge 17 ] && [ "$m" -le 21 ]; then
      JDK="$c"
      return 0
    fi
  done
  return 1
}
if ! find_jdk; then
  echo "  Android のアプリを作るのに Java 21 が要ります（Android Studio に入っている Java は新しすぎて使えません）"
  if [ -n "$BREW" ]; then
    read -r -p "  Homebrew で Java 21 を入れますか？（brew install openjdk@21。数分かかります）[y/N] " ans || ans=""
    case "$ans" in
      y | Y | yes)
        "$BREW" install openjdk@21 || fail "Java 21 を入れられませんでした。上のメッセージを確かめてください"
        find_jdk || fail "Java 21 を入れましたが、見つけられませんでした。もう一度実行してください"
        ;;
    esac
  fi
  [ -n "$JDK" ] || fail "Java 21 が見つかりません。ターミナルで「brew install openjdk@21」を実行してから、もう一度実行してください（Homebrew がなければ https://adoptium.net から「Temurin 21」の .pkg を入れます）"
fi
export JAVA_HOME="$JDK"
export PATH="$JDK/bin:$PATH"
echo "  Node.js：$(node -v) / Java：$(java_major "$JDK") / Android SDK：$SDK"

# ─── 1-2. アプリに署名する鍵（この Mac で 1 回だけ作る） ─────────
# Expo のひな形のままだと、だれでも持っている開発用の鍵（debug.keystore）で署名する。
# その鍵で作った「Noroshi のふりをしたアプリ」も上書きで入ってしまうので、この Mac だけの鍵で署名する。
# 鍵はリポジトリの外（~/.noroshi/android）に置き、Git には入れない
KEYDIR="$HOME/.noroshi/android"
KEYSTORE="$KEYDIR/release.keystore"
KEYPASS="$KEYDIR/keystore-password"
if [ ! -f "$KEYSTORE" ]; then
  say "アプリに署名する鍵を作ります（この Mac で 1 回だけ）"
  mkdir -p "$KEYDIR"
  chmod 700 "$HOME/.noroshi" "$KEYDIR"
  (umask 077 && openssl rand -hex 24 >"$KEYPASS")
  keytool -genkeypair -keystore "$KEYSTORE" -storetype PKCS12 -alias noroshi -keyalg RSA -keysize 4096 -validity 36500 \
    -dname "CN=Noroshi" -storepass:file "$KEYPASS" -keypass:file "$KEYPASS" >/dev/null
  chmod 600 "$KEYSTORE"
  echo "  ${KEYDIR} に置きました。この Mac から入れ直すときは、いつもこの鍵を使います"
  echo "  （消すと、次に入れるときに Android のアプリを一度消すことになります）"
fi
[ -s "$KEYPASS" ] || fail "署名の鍵のパスワード（${KEYPASS}）が読めません。${KEYDIR} を消してから、もう一度実行してください（Android のアプリは一度消すことになります）"

# ─── 2. コードを取ってくる ─────────────────────────────────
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
  # このスクリプト自体が新しくなっていたら、いま動いている古い写しはやめて、新しいほうで最初からやり直す
  # （やり直すほうは取ってこない。古いまま続けると、直した不具合がそのまま出る）
  if ! cmp -s "$0" "$NOROSHI_ANDROID_ROOT/scripts/android.sh"; then
    echo "  このスクリプトが新しくなったので、新しいほうでやり直します"
    COPY="$(mktemp "${TMPDIR:-/tmp}/noroshi-android.XXXXXX")"
    cp "$NOROSHI_ANDROID_ROOT/scripts/android.sh" "$COPY"
    rm -f "$0"
    NOROSHI_UPDATED=1 NOROSHI_ANDROID_ROOT="$NOROSHI_ANDROID_ROOT" exec bash "$COPY" "$@"
  fi
fi
BUILD="$(git rev-parse --short HEAD)"
echo "  コード：$(git log -1 --format='%h %s')"

say "部品を入れます（npm install）"
npm install

# ─── 3. つないでいる Android をさがす ────────────────────────
say "つないでいる Android をさがします"
"$ADB" start-server >/dev/null 2>&1 || true

prop() {
  { "$ADB" -s "$1" shell getprop "$2" </dev/null 2>/dev/null || true; } | tr -d '\r'
}
# READY：入れられる端末（1 行に 1 台：「シリアル<TAB>名前」）。UNAUTH：USB デバッグの許可を待っている台数
scan_devices() {
  READY=""
  UNAUTH=0
  OFFLINE=0
  rows="$("$ADB" devices 2>/dev/null | awk 'NR > 1 && NF >= 2 { print $1 "\t" $2 }' || true)"
  while IFS=$'\t' read -r serial state; do
    [ -n "$serial" ] || continue
    case "$state" in
      device)
        maker="$(prop "$serial" ro.product.manufacturer)"
        model="$(prop "$serial" ro.product.model)"
        release="$(prop "$serial" ro.build.version.release)"
        READY="${READY}${serial}	${maker} ${model}（Android ${release}）
"
        ;;
      unauthorized) UNAUTH=$((UNAUTH + 1)) ;;
      *) OFFLINE=$((OFFLINE + 1)) ;;
    esac
  done <<<"$rows"
  READY="$(printf '%s' "$READY" | grep . || true)"
}

scan_devices
if [ -z "$READY" ] && [ "$UNAUTH" -gt 0 ]; then
  echo "  Android の画面に「USB デバッグを許可しますか？」が出ています。"
  echo "  「このパソコンからの USB デバッグを常に許可する」にチェックを入れて「許可」を押してください（1 分待ちます）"
  i=0
  while [ -z "$READY" ] && [ "$i" -lt 30 ]; do
    sleep 2
    i=$((i + 1))
    scan_devices
  done
fi
if [ -z "$READY" ]; then
  if [ "$UNAUTH" -gt 0 ]; then
    fail "Android が USB デバッグを許可していません。画面のロックを外し、「USB デバッグを許可しますか？」で「許可」を押してから、もう一度実行してください。
  確認が出ないときは、「開発者向けオプション」の「USB デバッグ承認の取り消し」を押し、ケーブルを抜き差しする"
  fi
  offline=""
  [ "$OFFLINE" -gt 0 ] && offline="
  - 見つかったけれど応答しない端末があります。ケーブルを抜き差しするか、Android を再起動する"
  fail "Android が見つかりません。次を確かめてから、もう一度実行してください：
  - Android を USB ケーブルで Mac につなぎ、ロックを外しておく（充電だけのケーブルでは見つからない）
  - 「設定 → デバイス情報（端末情報）」の「ビルド番号」を 7 回押して「開発者向けオプション」を出し、その中の「USB デバッグ」をオンにする
    （「ビルド番号」の場所は機種でちがう。Galaxy は「設定 → 端末情報 → ソフトウェア情報」）
  - つないだときの USB の使い方を聞かれたら「ファイル転送」を選ぶ${offline}"
fi

COUNT="$(printf '%s\n' "$READY" | grep -c .)"
if [ "$COUNT" = 1 ]; then
  CHOICE="$READY"
else
  echo "  Android が $COUNT 台あります。入れる端末の番号を選んでください："
  OLDIFS="$IFS"
  IFS=$'\n'
  # shellcheck disable=SC2086
  select CHOICE in $READY; do [ -n "${CHOICE:-}" ] && break; done
  IFS="$OLDIFS"
fi
SERIAL="$(printf '%s' "$CHOICE" | cut -f1)"
NAME="$(printf '%s' "$CHOICE" | cut -f2)"
echo "  入れる先：${NAME}（${SERIAL}）"

# Noroshi は Android 7.0（API 24）から
SDK_INT="$(prop "$SERIAL" ro.build.version.sdk)"
case "$SDK_INT" in "" | *[!0-9]*) ;; *) [ "$SDK_INT" -ge 24 ] || fail "この Android は古すぎます（API ${SDK_INT}）。Noroshi は Android 7.0 から動きます" ;; esac
# その端末の CPU の分だけ作る（4 種類ぶん作るより、ずっと早い）
ABI="$(prop "$SERIAL" ro.product.cpu.abi)"
ARCH_ARG=""
case "$ABI" in arm64-v8a | armeabi-v7a | x86 | x86_64) ARCH_ARG="-PreactNativeArchitectures=$ABI" ;; esac

# ─── 4. 作る ─────────────────────────────────────────────
say "Android のプロジェクトを作り直します（expo prebuild）"
npx expo prebuild --platform android --clean
# アプリの名前（パッケージ名）。app.json の android.package か、.env の ANDROID_PACKAGE（app.config.js が読む）
PKG="$(sed -nE "s/^[[:space:]]*applicationId[[:space:]]+['\"]([^'\"]+)['\"].*/\1/p" android/app/build.gradle | head -1)"
[ -n "$PKG" ] || fail "android/app/build.gradle からアプリの名前（applicationId）を読めませんでした"
echo "  アプリの名前：$PKG"

# どのコードから作ったかを、アプリの 設定 → アプリの情報 の「build」に出す（更新できたかを見分けるため。iPhone・Mac アプリと同じ形）
DIRTY=""
git status --porcelain -- src app.json | grep -q . && DIRTY="+手元の変更"
export EXPO_PUBLIC_BUILD_ID="$BUILD$DIRTY · $(date '+%Y-%m-%d %H:%M')"

TASK="assembleRelease"
[ "$VARIANT" = debug ] && TASK="assembleDebug"
APK="android/app/build/outputs/apk/$VARIANT/app-$VARIANT.apk"
say "作ります（初回は 20〜40 分ほど。Android の道具と部品を 3GB ほど取ってきます。2 回目からは数分）"
# React Native は ccache が PATH にあると C++ のコンパイルに使う。Homebrew の ccache は、ほかの部品（fmt）が
# 上がると「Library not loaded: libfmt…」で動かなくなる。動かないときは、コンパイラをそのまま呼ぶ代わりの
# ccache を先に置いて、それを使わせる
if command -v ccache >/dev/null 2>&1 && ! ccache --version >/dev/null 2>&1; then
  SHIM="$(mktemp -d "${TMPDIR:-/tmp}/noroshi-ccache.XXXXXX")"
  printf '#!/bin/sh\nexec "$@"\n' >"$SHIM/ccache"
  chmod +x "$SHIM/ccache"
  export PATH="$SHIM:$PATH"
  echo "  ！ Homebrew の ccache が壊れているので、今回は使わずに作ります（直すときは：brew reinstall ccache）"
fi
LOG="$(mktemp "${TMPDIR:-/tmp}/noroshi-android-build.XXXXXX")"
STOREPASS="$(cat "$KEYPASS")"
# 署名の鍵は、Android Studio の「Generate Signed APK」と同じ指定（android.injected.signing.*）で渡す。
# android/ は prebuild --clean のたびに作り直すので、build.gradle には書かない
# Expo のひな形のメモリ（2GB・Metaspace 512MB）では、Gradle が途中で足りなくなることがあるので広げる
if (cd android && ./gradlew "app:$TASK" -x lint -x test --configure-on-demand --build-cache ${ARCH_ARG:+"$ARCH_ARG"} \
  "-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g -Dfile.encoding=UTF-8" \
  "-Pandroid.injected.signing.store.file=$KEYSTORE" \
  "-Pandroid.injected.signing.store.password=$STOREPASS" \
  "-Pandroid.injected.signing.key.alias=noroshi" \
  "-Pandroid.injected.signing.key.password=$STOREPASS") 2>&1 | tee "$LOG" && [ -f "$APK" ]; then
  rm -f "$LOG"
else
  hint=""
  if grep -Eqi "licen[cs]es? .*not (been )?accepted|not accepted the license" "$LOG"; then
    hint="Android SDK のライセンスに同意していない部品があります。Android Studio の「Settings… → Languages & Frameworks → Android SDK」を開き、「SDK Tools」で「NDK (Side by side)」と「CMake」にチェックを入れて「Apply」→ ライセンスに「Accept」してから、もう一度実行してください"
  elif grep -Eqi "No space left on device" "$LOG"; then
    hint="Mac の空き容量が足りません。10GB ほど空けてから、もう一度実行してください"
  elif grep -Eqi "Library not loaded: .*/opt/homebrew/" "$LOG"; then
    hint="Homebrew で入れた道具が壊れています（上の「Library not loaded」の行に名前が出ています）。brew upgrade を実行してから、もう一度実行してください"
  elif grep -Eqi "OutOfMemoryError|Java heap space" "$LOG"; then
    hint="作っている途中でメモリが足りなくなりました。ほかのアプリを閉じてから、もう一度実行してください"
  elif grep -Eqi "restricted method in java\.lang\.System|requires Java|Unsupported class file major version|Unsupported Java" "$LOG"; then
    hint="Java の版が合いません（使った Java：$(java_major "$JDK")）。Java 21 を使います。JAVA_HOME を消して（unset JAVA_HOME）から、もう一度実行してください"
  elif grep -Eqi "NDK .*(did not have a source\.properties|is not a valid)|CXX1101" "$LOG"; then
    hint="Android の NDK が途中までしか入っていません。${SDK}/ndk の中のフォルダを消してから、もう一度実行してください（自動で入れ直します）"
  elif grep -Eqi "Could not (resolve|download|GET)|UnknownHostException|Connection (refused|timed out|reset)|Read timed out" "$LOG"; then
    hint="部品を取ってこられませんでした。インターネットにつながっているか確かめてから、もう一度実行してください"
  fi
  rm -f "$LOG"
  fail "作れませんでした。${hint:+
$hint}
  （上の英語のメッセージのいちばん最初の「What went wrong」のところに、理由が出ています）"
fi

# この Mac の鍵で署名できたかを確かめる（Android の道具が署名の指定を読まなかったときに気づけるように）
SIGNER="$(ls "$SDK"/build-tools/*/apksigner 2>/dev/null | tail -1 || true)"
if [ -n "$SIGNER" ]; then
  got="$("$SIGNER" verify --print-certs "$APK" 2>/dev/null | sed -nE 's/.*certificate SHA-256 digest: ([0-9a-fA-F]+).*/\1/p' | head -1 | tr 'A-F' 'a-f' || true)"
  want="$(keytool -list -v -keystore "$KEYSTORE" -storepass:file "$KEYPASS" -alias noroshi 2>/dev/null | sed -nE 's/^[[:space:]]*SHA256: ([0-9A-Fa-f:]+).*/\1/p' | head -1 | tr -d ':' | tr 'A-F' 'a-f' || true)"
  if [ -n "$got" ] && [ -n "$want" ] && [ "$got" != "$want" ]; then
    echo "  ！ 作ったアプリが、この Mac の鍵でなく開発用の鍵で署名されていました（Android の道具が署名の指定を読まなかった）。このまま入れます"
  fi
fi

# ─── 5. 入れる ──────────────────────────────────────────
say "${NAME} に入れます"
echo "  Android の画面に「インストールしますか？」や「Play プロテクト」の確認が出たら、許可してください"
install_apk() {
  "$ADB" -s "$SERIAL" install -r -d "$APK" </dev/null 2>&1 || true
}
OUT="$(install_apk)"
if printf '%s\n' "$OUT" | grep -Eq "INSTALL_FAILED_UPDATE_INCOMPATIBLE|INSTALL_FAILED_VERSION_DOWNGRADE|signatures do not match"; then
  # 前の Noroshi を、別の鍵（EAS Build・ほかのパソコン・Android Studio など）で作っていた。上書きはできない
  echo
  echo "  前に入れた Noroshi（${PKG}）は、ほかの方法（EAS Build・ほかのパソコンなど）で作ったもので、上書きできません。"
  echo "  消してから入れ直せます。消すと、ログイン・設定・この端末に保存した DM の記録も消えます"
  echo "  （秘密鍵でログインしていたなら、先に nsec を控えておいてください。リモート署名なら、署名アプリでつなぎ直します）"
  ans=""
  read -r -p "  前の Noroshi を消して入れ直しますか？ [y/N] " ans || ans=""
  case "$ans" in
    y | Y | yes | YES)
      "$ADB" -s "$SERIAL" uninstall "$PKG" </dev/null >/dev/null 2>&1 || true
      OUT="$(install_apk)"
      ;;
    *) fail "入れるのをやめました。前の Noroshi はそのままです" ;;
  esac
fi
if ! printf '%s\n' "$OUT" | grep -Eq "^Success"; then
  printf '%s\n' "$OUT" | sed 's/^/  /' >&2
  hint=""
  if printf '%s\n' "$OUT" | grep -Eq "INSTALL_FAILED_USER_RESTRICTED"; then
    hint="Android がパソコンからのインストールを止めました。「開発者向けオプション」の「USB 経由でインストール」をオンにしてから、もう一度実行してください
  （Xiaomi・Redmi・POCO は、オンにするのに Mi アカウントでのログインが要ることがあります）"
  elif printf '%s\n' "$OUT" | grep -Eqi "INSTALL_FAILED_ABORTED|User rejected|canceled by user"; then
    hint="Android に出た確認で「インストール」を押してから、もう一度実行してください"
  elif printf '%s\n' "$OUT" | grep -Eq "INSTALL_FAILED_INSUFFICIENT_STORAGE"; then
    hint="Android の空き容量が足りません。300MB ほど空けてから、もう一度実行してください"
  elif printf '%s\n' "$OUT" | grep -Eqi "INSTALL_FAILED_VERIFICATION_FAILURE|Play Protect"; then
    hint="Play プロテクトに止められました。Android に出た確認で「詳細」→「このままインストール」を押してから、もう一度実行してください"
  elif printf '%s\n' "$OUT" | grep -Eqi "device .*not found|device offline|unauthorized|no devices"; then
    hint="入れている途中で Android とのつながりが切れました。ケーブルをつなぎ直してロックを外し、もう一度実行してください（作るところは 2 回目から数分です）"
  fi
  fail "入れられませんでした。${hint:+
$hint}"
fi

if [ "$VARIANT" = debug ]; then
  # 開発用は Mac の npx expo start（8081 番）から中身を読む。USB の向こうから Mac の 8081 番に届くようにする
  "$ADB" -s "$SERIAL" reverse tcp:8081 tcp:8081 </dev/null >/dev/null 2>&1 || true
fi
"$ADB" -s "$SERIAL" shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 </dev/null >/dev/null 2>&1 || true

say "入れました"
echo "  - ${NAME} で Noroshi が開きます（開かなければ、アプリの一覧の Noroshi を押す）"
echo "  - 設定 → アプリの情報 の build が $BUILD で始まっていれば最新です"
if [ "$VARIANT" = release ]; then
  echo "  - アプリの中にプログラムがまるごと入っているので、Mac がなくても使えます。期限もありません"
  echo "  - 更新するときは、もう一度：bash scripts/android.sh（上書きで入るので、ログイン・設定はそのまま）"
else
  echo "  - 開発用で入れたので、このフォルダーで npx expo start を動かしているあいだだけ開けます（USB でつないだまま）"
fi
