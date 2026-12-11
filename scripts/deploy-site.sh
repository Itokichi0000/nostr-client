#!/usr/bin/env bash
# Noroshi の紹介と使い方のサイト（site/dist。紹介は site/intro、使い方は /help/）を、Nostr（nsite）に上げる。自分の Mac で動かす。
#
#   bash scripts/deploy-site.sh npub1…（自分の npub）
#
# 1. src/help/guide.json から site/dist を作り直す（scripts/make-help-site.mjs）
# 2. nsyte（https://github.com/sandwichfarm/nsyte）で、ファイルを Blossom に置き、場所の一覧（kind 15128）に署名してリレーに出す
#    署名は自分の鍵で行う。秘密鍵は打ち込まない：署名アプリ（Clave・nsec.app など）の bunker:// でつなぐ（nsyte bunker connect）
#    NOROSHI_SITE_SEC に bunker:// か nbunksec を入れておくと、それで署名する（シェルの履歴・ファイルに nsec を残さない）
# 3. 上げた人の npub を src/config/helpSite.json に書く（アプリの左上の Noroshi が、このサイトを開くようになる。コミットして作り直す）
#
# 置き場所（リレー・Blossom サーバー）は site/.nsite/config.json
set -euo pipefail

NPUB="${1:-}"
if [[ ! "$NPUB" =~ ^npub1[02-9ac-hj-np-z]{58}$ ]]; then
  echo "使い方：bash scripts/deploy-site.sh npub1…（サイトを上げる自分の npub）" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v nsyte >/dev/null 2>&1; then
  echo "nsyte がありません。入れてから、もう一度動かしてください：" >&2
  echo "  curl -fsSL https://nsyte.run/get/install.sh | bash" >&2
  echo "（または Deno で：deno install -A -f -g -n nsyte jsr:@nsyte/cli）" >&2
  exit 1
fi

echo "▶ サイトを作っています（site/intro と src/help/guide.json から）"
node scripts/make-help-site.mjs

cd site
if [ -n "${NOROSHI_SITE_SEC:-}" ]; then
  echo "▶ NOROSHI_SITE_SEC の署名者で上げます"
  nsyte deploy ./dist --fallback /index.html --sec "$NOROSHI_SITE_SEC"
else
  echo "▶ 上げます。署名者を聞かれたら、署名アプリの bunker:// でつないでください（秘密鍵は打ち込まない）"
  echo "  （先に nsyte bunker connect 'bunker://…' でつないでおくこともできます）"
  nsyte deploy ./dist --fallback /index.html
fi
cd "$ROOT"

printf '{\n  "npub": "%s"\n}\n' "$NPUB" > src/config/helpSite.json
echo
echo "✓ 上げました：https://${NPUB}.nsite.lol/（紹介）・https://${NPUB}.nsite.lol/help/（使い方）"
echo "  src/config/helpSite.json に npub を書きました。コミットしてアプリを作り直すと、左上の Noroshi からこのサイトが開きます"
echo "  （署名した鍵と、ここで書いた npub が同じかを確かめてください。違うと、アプリからは開けません）"
