#!/bin/bash
# Noroshi の Mac アプリを最新のコードで作り直し、アプリケーションフォルダに入れ直す（Mac で）。
#   bash desktop/update.sh                          … いまのブランチの最新で
#   bash desktop/update.sh claude/sharp-wozniak-i4cmed … そのブランチに切り替えて
# .dmg は使わない（古い .dmg を開いたままだと、同じ名前のそちらを入れてしまうため）
set -e
# 全体を { } で囲んで、はじめに最後まで読ませる（取ってきたときにこのファイルが書き換わっても、続きがおかしくならない）
{
cd "$(dirname "$0")/.."
BRANCH="${1:-$(git rev-parse --abbrev-ref HEAD)}"
SELF="desktop/update.sh"
BEFORE="$(cksum <"$SELF")"

if [ -z "${NOROSHI_UPDATED:-}" ]; then
echo "== $BRANCH の最新を取ってきます"
# npm install が書き換えた package-lock.json などで git が止まらないよう、手元の変更はしまっておく
if ! git diff --quiet || ! git diff --cached --quiet; then
  git stash push -m "noroshi-update $(date +%F-%H%M)"
  echo "（手元の変更は git stash にしまいました。戻すときは git stash pop）"
fi
git fetch origin "$BRANCH"
git checkout "$BRANCH"
git merge --ff-only "origin/$BRANCH"
# このスクリプト自体が新しくなっていたら、新しいほうでやり直す（やり直すほうは取ってこない）
if [ "$(cksum <"$SELF")" != "$BEFORE" ]; then
  echo "== このスクリプトが新しくなったので、新しいほうでやり直します"
  NOROSHI_UPDATED=1 exec bash "$SELF" "$BRANCH"
fi
fi
BUILD="$(git rev-parse --short HEAD)"
echo "== コード: $(git log -1 --format='%h %s')"

npm install
cd desktop
npm install
npm run mac

echo "== アプリケーションフォルダに入れ直します"
osascript -e 'quit app "Noroshi"' >/dev/null 2>&1 || true
sleep 2
# 開いたままの古い .dmg は外す
for v in /Volumes/Noroshi*; do [ -d "$v" ] && hdiutil detach "$v" -quiet || true; done
APP="$(ls -d dist/mac-universal/Noroshi.app dist/mac*/Noroshi.app 2>/dev/null | head -1)"
if [ -z "$APP" ]; then echo "作った Noroshi.app が見つかりません（desktop/dist を確かめてください）"; exit 1; fi
rm -rf /Applications/Noroshi.app
ditto "$APP" /Applications/Noroshi.app
open /Applications/Noroshi.app
echo "== 入れ直しました。設定 → アプリの情報 の build が $BUILD で始まっていれば最新です"
exit 0
}
