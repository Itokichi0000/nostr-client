#!/bin/bash
# Noroshi の Mac アプリを最新のコードで作り直し、アプリケーションフォルダに入れ直す（Mac で）。
#   bash desktop/update.sh                          … いまのブランチの最新で
#   bash desktop/update.sh claude/sharp-wozniak-i4cmed … そのブランチに切り替えて
# .dmg は使わない（古い .dmg を開いたままだと、同じ名前のそちらを入れてしまうため）
#
# 守っていること：
# - 手元に変更があるときは作らない（何が入ったアプリか分からなくなるので。前は git stash にしまって続けていた）
# - 依存は package-lock.json のとおりに入れる（npm ci）。入れるときのスクリプト（postinstall など）は動かさず、
#   要るもの（Electron 本体の取得）だけをこちらで名指しして動かす
# - 署名したタグを確かめる（選べる）：NOROSHI_VERIFY_TAG=1 bash desktop/update.sh のように付けると、
#   取ってきた最新（HEAD）を指すタグがあり、git verify-tag で署名を確かめられたときだけ作る。
#   確かめる鍵は、前もって git に入れておく（gpg --import、または SSH 署名なら gpg.ssh.allowedSignersFile）
set -euo pipefail
# 全体を { } で囲んで、はじめに最後まで読ませる（取ってきたときにこのファイルが書き換わっても、続きがおかしくならない）
{
cd "$(dirname "$0")/.."
BRANCH="${1:-$(git rev-parse --abbrev-ref HEAD)}"
# 手元の変更（追跡しているファイル）があれば止める。まだ git にないファイルは見ない（desktop/app・dist など）
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "手元に変更があるので止めます。git status で確かめて、コミットするか git stash でしまってから、もう一度どうぞ"
  exit 1
fi
SELF="desktop/update.sh"
BEFORE="$(cksum <"$SELF")"

if [ -z "${NOROSHI_UPDATED:-}" ]; then
echo "== $BRANCH の最新を取ってきます"
git fetch --tags origin "$BRANCH"
git checkout "$BRANCH"
git merge --ff-only "origin/$BRANCH"
# 署名したタグを確かめる（NOROSHI_VERIFY_TAG=1 のときだけ）。新しいスクリプトでやり直す前に確かめる
# （確かめていないコードを動かさない）
if [ "${NOROSHI_VERIFY_TAG:-}" = "1" ]; then
  TAG="$(git tag --points-at HEAD | head -1)"
  if [ -z "$TAG" ]; then echo "最新（$(git rev-parse --short HEAD)）を指すタグがありません。署名したタグを付けてから"; exit 1; fi
  if ! git verify-tag "$TAG"; then echo "タグ $TAG の署名を確かめられませんでした。作るのをやめます"; exit 1; fi
  echo "== タグ $TAG の署名を確かめました"
fi
# このスクリプト自体が新しくなっていたら、新しいほうでやり直す（やり直すほうは取ってこない）
if [ "$(cksum <"$SELF")" != "$BEFORE" ]; then
  echo "== このスクリプトが新しくなったので、新しいほうでやり直します"
  NOROSHI_UPDATED=1 exec bash "$SELF" "$BRANCH"
fi
fi
BUILD="$(git rev-parse --short HEAD)"
echo "== コード: $(git log -1 --format='%h %s')"

# package-lock.json のとおりに入れる。入れるときのスクリプトは動かさない
npm ci --ignore-scripts
cd desktop
npm ci --ignore-scripts
# 要るスクリプトだけを名指しで動かす：Electron 本体を取ってくる（Electron の公開の SHASUMS で確かめる）
node node_modules/electron/install.js
npm run mac

echo "== アプリケーションフォルダに入れ直します"
osascript -e 'quit app "Noroshi"' >/dev/null 2>&1 || true
sleep 2
# 開いたままの古い .dmg は外す
for v in /Volumes/Noroshi*; do [ -d "$v" ] && hdiutil detach "$v" -quiet || true; done
APP="$(ls -d dist/mac-universal/Noroshi.app dist/mac*/Noroshi.app 2>/dev/null | head -1 || true)"
if [ -z "$APP" ]; then echo "作った Noroshi.app が見つかりません（desktop/dist を確かめてください）"; exit 1; fi
rm -rf /Applications/Noroshi.app
ditto "$APP" /Applications/Noroshi.app
open /Applications/Noroshi.app
echo "== 入れ直しました。設定 → アプリの情報 の build が $BUILD で始まっていれば最新です"
exit 0
}
