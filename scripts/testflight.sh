#!/bin/bash
# Noroshi を TestFlight に届ける。準備ができているかを 1 つずつ確かめ、足りないところは案内して、ビルドして送るまでを行う（Mac で実行する）。
#   bash scripts/testflight.sh            … main の最新を取ってきて、確かめて、ビルドして TestFlight に送る
#   bash scripts/testflight.sh <ブランチ>  … そのブランチの最新で
#   bash scripts/testflight.sh --here     … 手元のコードのまま（取ってこない）
#   --check   … 確かめるだけ（ビルドしない）
#   --update  … ビルドし直さずに、JavaScript の直しだけを届ける（npm run update）
#   --setup   … 一度済ませた準備（TestFlight のグループ・自動で届ける）も、もう一度案内する
# ビルドは Expo のサーバー（EAS Build）で行うので、Xcode は要らない。済んだ準備は ~/.noroshi/testflight に覚えて、次から聞かない
# macOS に入っている bash（3.2）で動くように書いている（mapfile・連想配列などは使わない）
set -euo pipefail

# 途中でブランチを切り替えると、このファイル自体が書き換わる（bash は読みながら動くので、続きがおかしくなる）。
# はじめに写しを作って、写しのほうで動かす
if [ -z "${NOROSHI_TF_ROOT:-}" ]; then
  NOROSHI_TF_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
  COPY="$(mktemp "${TMPDIR:-/tmp}/noroshi-testflight.XXXXXX")"
  cp "$0" "$COPY"
  NOROSHI_TF_ROOT="$NOROSHI_TF_ROOT" exec bash "$COPY" "$@"
fi
trap 'rm -f "$0"' EXIT
cd "$NOROSHI_TF_ROOT"

say() { printf '\n== %s\n' "$*"; }
ok() { printf '  ○ %s\n' "$*"; }
note() { printf '  ！ %b\n' "$*"; }
fail() {
  printf '\n✗ %b\n' "$*" >&2
  exit 1
}
# y と答えたら 0
ask() {
  local reply=""
  printf '  %s [y/N] ' "$1"
  { read -r reply </dev/tty; } 2>/dev/null || reply=""
  case "$reply" in y | Y | yes | はい) return 0 ;; *) return 1 ;; esac
}
open_url() {
  echo "  $1"
  if command -v open >/dev/null 2>&1; then open "$1" >/dev/null 2>&1 || true; fi
}
# EAS の CLI（いつも新しいもの）。.env は読ませない：EAS のサーバーには .env がないので、
# 読むと手元とサーバーで中身の型（fingerprint）が食い違い、「Configure expo-updates」で止まる（2026-10-31 に起きた）
eas() { EXPO_NO_DOTENV=1 npx -y eas-cli@latest "$@"; }

BRANCH=main
FETCH=1
[ -n "${NOROSHI_UPDATED:-}" ] && FETCH=0
MODE=build
RESETUP=0
for a in "$@"; do
  case "$a" in
    --here) FETCH=0 ;;
    --check) MODE=check ;;
    --update) MODE=update ;;
    --setup) RESETUP=1 ;;
    -h | --help)
      sed -n '2,10p' "$NOROSHI_TF_ROOT/scripts/testflight.sh"
      exit 0
      ;;
    -*) fail "知らないオプションです：${a}（--here・--check・--update・--setup が使えます）" ;;
    *) BRANCH="$a" ;;
  esac
done

STATE_DIR="$HOME/.noroshi"
STATE="$STATE_DIR/testflight"
mkdir -p "$STATE_DIR"
touch "$STATE"
done_before() { [ "$RESETUP" = 0 ] && grep -qx "$1" "$STATE" 2>/dev/null; }
remember() { grep -qx "$1" "$STATE" 2>/dev/null || echo "$1" >>"$STATE"; }

# ─── 1. 道具 ─────────────────────────────────────────────
say "道具を確かめます"
command -v git >/dev/null || fail "git が見つかりません。Mac なら、ターミナルで次を実行して入れてください：\n  xcode-select --install"
command -v node >/dev/null || fail "Node.js が見つかりません。https://nodejs.org から LTS を入れてください"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || fail "Node.js が古いです（$(node -v)）。https://nodejs.org から LTS（20 以上）を入れ直してください"
command -v npx >/dev/null || fail "npx が見つかりません。Node.js を入れ直してください"
ok "Node.js $(node -v) / git $(git --version | awk '{print $3}')"

# ─── 2. コードを取ってくる ─────────────────────────────────
if [ "$FETCH" = 1 ]; then
  say "$BRANCH の最新を取ってきます（古いコードのままビルドしないように）"
  # npm install が書き換えた package-lock.json などで git が止まらないよう、手元の変更はしまっておく
  if ! git diff --quiet || ! git diff --cached --quiet; then
    git stash push -m "noroshi-testflight $(date +%F-%H%M)"
    echo "  （手元の変更は git stash にしまいました。戻すときは git stash pop）"
  fi
  git fetch origin "$BRANCH"
  git checkout "$BRANCH"
  git merge --ff-only "origin/$BRANCH" || fail "手元の $BRANCH に、取ってきたものと合わない変更があります。git status で確かめてください"
  # このスクリプト自体が新しくなっていたら、新しいほうで最初からやり直す（やり直すほうは取ってこない）
  if ! cmp -s "$0" "$NOROSHI_TF_ROOT/scripts/testflight.sh"; then
    echo "  このスクリプトが新しくなったので、新しいほうでやり直します"
    COPY="$(mktemp "${TMPDIR:-/tmp}/noroshi-testflight.XXXXXX")"
    cp "$NOROSHI_TF_ROOT/scripts/testflight.sh" "$COPY"
    rm -f "$0"
    NOROSHI_UPDATED=1 NOROSHI_TF_ROOT="$NOROSHI_TF_ROOT" exec bash "$COPY" "$@"
  fi
fi
ok "コード：$(git log -1 --format='%h %s')"

# 古いコードの見分け：App Store Connect のアプリの番号（ascAppId）は 2026-10-31 の直しで書いた。
# ないなら、「Configure expo-updates」で止まる前の版のまま
ASC_APP_ID="$(node -p 'try { require("./eas.json").submit.production.ios.ascAppId || "" } catch { "" }')"
[ -n "$ASC_APP_ID" ] || fail "eas.json に App Store Connect のアプリの番号（ascAppId）がありません。コードが古いままです。\n  --here を付けずに実行して、main の最新を取ってきてください"
OWNER="$(node -p 'require("./app.json").expo.owner || ""')"
SLUG="$(node -p 'require("./app.json").expo.slug')"
BUNDLE="$(node -p 'require("./app.json").expo.ios.bundleIdentifier')"

say "部品を入れます（npm ci）"
# npm install だと package-lock.json が書き換わり、コミットしていない変更ができる（EAS に送るものと手元が食い違う）
npm ci --no-audit --no-fund

# ─── 3. Expo のアカウント ───────────────────────────────────
say "Expo にログインしているかを確かめます"
WHO="$(eas whoami 2>/dev/null | head -1 || true)"
if [ -z "$WHO" ] || printf '%s' "$WHO" | grep -qi "not logged in"; then
  echo "  まだログインしていません。Expo のアカウント（${OWNER}）でログインしてください"
  eas login
  WHO="$(eas whoami 2>/dev/null | head -1 || true)"
  [ -n "$WHO" ] || fail "ログインできませんでした。もう一度実行してください"
fi
ok "Expo：${WHO}"
if [ -n "$OWNER" ] && [ "$WHO" != "$OWNER" ]; then
  note "このプロジェクトの持ち主は ${OWNER} です。いまは ${WHO} でログインしています。\n     ビルドで「権限がない」と言われたら、${OWNER} でログインし直してください（npx eas-cli@latest logout → login）"
fi
eas project:info >/dev/null 2>&1 || fail "このプロジェクト（${OWNER}/${SLUG}）を開けません。${OWNER} のアカウントでログインしているか確かめてください"
ok "EAS のプロジェクト：${OWNER}/${SLUG}"

# ─── 4. 点検 ─────────────────────────────────────────────
say "点検します（npm run testflight:check）"
# 点検は .env があるときに「手元とサーバーで型が同じか」も見る（ビルドは上の eas() で .env を読まないので、ここが ✕ でも止めない）
if ! npm run testflight:check; then
  if [ -f .env ]; then
    note "点検に ✕ がありました。.env が原因の「型が違う」だけなら、ビルドでは .env を読まないので続けられます"
    ask "続けますか？（✕ が .env の型のことだけのとき）" || fail "点検の ✕ を直してから、もう一度実行してください（→ のとおりに）"
  else
    fail "点検の ✕ を直してから、もう一度実行してください（→ のとおりに）"
  fi
fi

if [ "$MODE" = check ]; then
  say "確かめるだけなので、ここで終わります"
  exit 0
fi

# ─── 5. Apple Developer Program ─────────────────────────────
if ! done_before apple-developer; then
  say "Apple Developer Program"
  echo "  TestFlight には Apple Developer Program（年額・有料）の登録が要ります。"
  echo "  App Store Connect（https://appstoreconnect.apple.com）にログインして「アプリ」が開ければ登録済みです"
  if ask "App Store Connect に入れますか？"; then
    remember apple-developer
  else
    open_url "https://developer.apple.com/programs/enroll/"
    fail "登録が済んで App Store Connect に入れるようになってから、もう一度実行してください（支払いのあと 1〜2 日かかることがあります）"
  fi
fi

# ─── 6. ビルドして送る（または更新だけ） ──────────────────────
if [ "$MODE" = update ]; then
  say "ビルドし直さずに、JavaScript の直しを届けます（npm run update）"
  npm run update
else
  say "ビルドして TestFlight に送ります（Expo のサーバーで 15〜30 分）"
  echo "  はじめてのときは、いくつか聞かれます。基本はすべて Enter（はい）で進めます："
  echo "    ・Apple ID でのログイン（2 ファクタ認証のコードも）・チームの選択"
  echo "    ・配布用の証明書とプロファイルを作るか → はい（EAS が作って預かります）"
  echo "    ・App Store Connect の API キーを作るか → はい（次から送るときにログインを聞かれなくなり、自動で届けるときにも使います）"
  LOG="$(mktemp "${TMPDIR:-/tmp}/noroshi-eas-build.XXXXXX")"
  set +e
  if [ "$(uname)" = Darwin ]; then
    # 画面の記録を残しながら動かす（tee でつなぐと、EAS が「質問に答えられない画面」と見なして Apple のログインを聞けない）
    script -q "$LOG" env EXPO_NO_DOTENV=1 npx -y eas-cli@latest build --platform ios --profile production --auto-submit
    STATUS=$?
  elif script --version 2>/dev/null | grep -q util-linux; then
    # Linux の script（書き方が Mac と違う。-e で中のコマンドの終わりの値を返す）
    script -q -e -c "EXPO_NO_DOTENV=1 npx -y eas-cli@latest build --platform ios --profile production --auto-submit" "$LOG"
    STATUS=$?
  else
    eas build --platform ios --profile production --auto-submit
    STATUS=$?
  fi
  set -e
  # script の終わりの値が、中のコマンドの値にならない Mac もあるので、記録の文でも見る
  if grep -q "Build failed\|build failed" "$LOG" 2>/dev/null; then STATUS=1; fi
  if [ "$STATUS" != 0 ]; then
    URL="$(grep -Eo 'https://expo\.dev/accounts/[^ ]+/builds/[0-9a-f-]+' "$LOG" | tail -1 || true)"
    SUB_URL="$(grep -Eo 'https://expo\.dev/accounts/[^ ]+/submissions/[0-9a-f-]+' "$LOG" | tail -1 || true)"
    BUILD_ID="${URL##*/}"
    # わけを探すのは、最後にうまくいった行（✔）より後ろだけ。前には「credentials」「Provisioning Profile」など、
    # うまくいったときにも出る言葉が並ぶ。Node の警告（localStorage is not available など）も除く
    TAIL="$(awk '/✔/ { buf = ""; next } { buf = buf $0 "\n" } END { printf "%s", buf }' "$LOG" | grep -v 'ExperimentalWarning\|trace-warnings' || true)"
    if grep -q "Build finished" "$LOG" && ! grep -q "Build failed\|build failed" "$LOG"; then
      # ビルドはできた。止まったのは App Store Connect に送るところ（Ctrl+C で抜けたときもここ）
      printf '\n！ ビルドはできました。止まったのは App Store Connect に送るところです。\n' >&2
      echo "  Ctrl+C で抜けたときは、送る作業は Expo のサーバーで続いています。下の送信の記録が「Submitted」になっていれば届いています" >&2
      echo "  （そのあと Apple の処理に 5〜15 分。終わると TestFlight にビルドが並び、メールが届きます）" >&2
      [ -n "$SUB_URL" ] && echo "  送信の記録：$SUB_URL" >&2
      if [ -n "$BUILD_ID" ]; then
        echo "  送れていなければ、ビルドし直さずに送り直せます：npx eas-cli@latest submit --platform ios --profile production --id ${BUILD_ID}" >&2
      fi
      rm -f "$LOG"
      exit 1
    fi
    if [ -n "$URL" ] && ! grep -q "Build failed\|build failed\|Configure expo-updates" "$LOG" \
      && ! printf '%s' "$TAIL" | grep -qiE 'error|✖|failed|not available'; then
      # 送り出したあと、ビルドの終わりを待つところで抜けた（Ctrl+C など）。ビルドはサーバーで続いている
      printf '\n！ ビルドの終わりを待つところで止まりました。\n' >&2
      echo "  Ctrl+C で抜けたときは、ビルドと TestFlight への送信は Expo のサーバーで続いています。下の記録のページで終わったかを見てください" >&2
      echo "  記録：$URL" >&2
      rm -f "$LOG"
      exit 1
    fi
    printf '\n✗ ビルドできませんでした。\n' >&2
    if grep -q "Configure expo-updates" "$LOG"; then
      echo "  「Configure expo-updates」で止まりました。手元とサーバーで中身の型（fingerprint）が違います。" >&2
      echo "  次を実行して「手元とサーバーで中身の型が同じか」の行を見てください：npm run testflight:check" >&2
      echo "  それでも同じなら、下の記録のページの「Configure expo-updates」の段の赤い行を知らせてください" >&2
    elif printf '%s' "$TAIL" | grep -qi "Apple Developer Program\|no team\|not a member"; then
      echo "  Apple Developer Program の登録が、まだ使えるようになっていないかもしれません" >&2
    elif printf '%s' "$TAIL" | grep -qiE "identifier.{0,120}not available"; then
      echo "  アプリの ID（${BUNDLE}）がほかで使われています。docs/development.md の 3 章「うまくいかないとき」を見てください" >&2
    elif printf '%s' "$TAIL" | grep -qi "credentials\|certificate\|provisioning"; then
      echo "  証明書・プロファイルの問題です。次で作り直せます：npx eas-cli@latest credentials --platform ios" >&2
    fi
    [ -n "$URL" ] && echo "  記録：$URL" >&2
    rm -f "$LOG"
    exit 1
  fi
  rm -f "$LOG"
  remember first-build
  ok "ビルドできて、App Store Connect に送りました。Apple の処理に 5〜15 分かかります（終わるとメールが届きます）"
fi

# ─── 7. 自分の iPhone に入れる（内部テスト） ──────────────────
TF_URL="https://appstoreconnect.apple.com/apps/${ASC_APP_ID}/testflight/ios"
if ! done_before internal-testers; then
  say "自分の iPhone に入れる準備（最初の 1 回だけ）"
  echo "  1. いま開く App Store Connect の TestFlight のページで、左の「内部テスト」の ＋ からグループを作り、自分の Apple ID を足す"
  echo "  2. そのグループで「自動配信（Automatic Distribution）」をオンにする（新しいビルドが審査なしで自分に届く）"
  echo "  3. iPhone に App Store から「TestFlight」アプリを入れ、届いた招待から Noroshi を入れる"
  echo "  4. TestFlight アプリの Noroshi で「自動アップデート」をオンにする"
  open_url "$TF_URL"
  if ask "済みましたか？（まだなら、あとで bash scripts/testflight.sh --check --setup でもう一度案内します）"; then remember internal-testers; fi
fi

# ─── 8. main に入ったら自動で届ける（EAS Workflows） ──────────
if ! done_before github-linked; then
  say "main に入ったら自動で届ける準備（最初の 1 回だけ。しなくても、このスクリプトで手で送れます）"
  echo "  いま開く Expo のページで「GitHub」→ Expo の GitHub アプリを入れ、Itokichi0000/nostr-client をつなぐ"
  echo "  （GitHub の Secrets に鍵を置く必要はありません。App Store Connect の API キーは、上のビルドで EAS に預けてあります）"
  open_url "https://expo.dev/accounts/${OWNER}/projects/${SLUG}/github"
  if ask "つなぎましたか？"; then
    remember github-linked
    if ask "試しに自動で届ける流れを 1 回動かしますか？（型が同じなら数分の更新、違えばビルドになります）"; then
      eas workflow:run .eas/workflows/testflight.yml
    fi
  fi
fi

say "終わりました"
echo "  TestFlight：$TF_URL"
echo "  ・これからは、プルリクエストを main にマージするだけで届きます（自動で届ける準備をしたとき）"
echo "  ・手で送るときは、もう一度このスクリプトを実行します（JavaScript だけの直しは --update で数分）"
echo "  ・TestFlight のビルドは 90 日で切れます。60 日ほどたったら、もう一度このスクリプトでビルドし直してください"
