#!/usr/bin/env bash
# 点検用の写し（noroshi-review）を、いまのコードで作り直す（CLAUDE.md 10-69 の手順）。
#
#   bash scripts/make-review-copy.sh                 … 写しを作って、noroshi-review に 1 つのコミットとして送る
#   bash scripts/make-review-copy.sh --out <フォルダ> … 写しをフォルダに作るだけ（送らない。中身を見るとき）
#   REVIEW_REMOTE=<URL> bash scripts/make-review-copy.sh … 送り先を変える
#
# 写しはいずれ公開するので、アプリを読む・動かすのに要るものだけにする（2026-11-26）。
# 履歴は入れない（git archive。送るときも毎回 1 つのコミットに作り直して強制 push する）。
# 開発の経緯・作業の指示・自分の端末や配布のための道具は除き、README は docs/review/README.md（短いもの）に替え、
# 点検する人向けの docs/review/SECURITY.md・ARCHITECTURE.md を根元に置く。
# 写しで直さない。見つかったことはこのリポジトリで直して、また写し直す。
# macOS の bash 3.2 で動く書き方にする（CLAUDE.md 10-46）
set -euo pipefail

REMOTE="${REVIEW_REMOTE:-https://github.com/Itokichi0000/noroshi-review.git}"
OUT=""
if [ "${1:-}" = "--out" ]; then
  OUT="${2:-}"
  if [ -z "$OUT" ]; then
    echo "--out のあとに、写しを作るフォルダを書いてください" >&2
    exit 1
  fi
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ -n "$(git status --porcelain)" ]; then
  echo "コミットしていない変更があります。写しはコミット済みのコード（HEAD）から作るので、先にコミットしてください" >&2
  exit 1
fi

SHA="$(git rev-parse --short HEAD)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/noroshi-review.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
SNAP="$WORK/snapshot"
mkdir -p "$SNAP"

echo "→ いまのコード（${SHA}）を写します"
git archive HEAD | tar -x -C "$SNAP"

# 開発の経緯・作業の指示・CI・自分の端末や配布のための道具は写さない
rm -rf "$SNAP/CLAUDE.md" "$SNAP/HISTORY.md" "$SNAP/AI-FACTORY-SETUP.md" "$SNAP/AGENTS.md" \
  "$SNAP/docs" "$SNAP/.github" "$SNAP/.claude" "$SNAP/.eas" \
  "$SNAP/scripts/ai_factory.py" "$SNAP/scripts/make-review-copy.sh" "$SNAP/scripts/testflight.sh" \
  "$SNAP/scripts/iphone.sh" "$SNAP/scripts/iphone-devices.mjs" "$SNAP/scripts/android.sh" \
  "$SNAP/scripts/deploy-site.sh" "$SNAP/scripts/testflight-check.mjs" "$SNAP/scripts/eas-update.mjs" \
  "$SNAP/desktop/update.sh"
cp docs/review/README.md "$SNAP/README.md"
cp docs/review/SECURITY.md "$SNAP/SECURITY.md"
cp docs/review/ARCHITECTURE.md "$SNAP/ARCHITECTURE.md"
cp docs/review/THIRD_PARTY.md "$SNAP/THIRD_PARTY.md"

# 消した道具を呼ぶ npm の scripts も外す
node -e '
const fs = require("fs");
const p = process.argv[1];
const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
for (const k of ["iphone", "android:device", "testflight", "testflight:check", "testflight:all", "testflight:rebuild", "update", "site:deploy"]) delete pkg.scripts[k];
fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + "\n");
' "$SNAP/package.json"

# コメントの中の開発メモへの道しるべ（「CLAUDE.md 10-63 章」など）は、写しでは指す先がないので消す
find "$SNAP" -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.js' -o -name '*.mjs' -o -name '*.cjs' -o -name '*.kt' \) -not -path '*/node_modules/*' -print0 |
  xargs -0 perl -Mutf8 -CSD -i -pe 's/[（(]CLAUDE\.md [0-9]+-[0-9]+(?:[・、][0-9]+-[0-9]+)*(?: ?章| の手順)?[）)]//g; s/。CLAUDE\.md [0-9]+-[0-9]+(?:[・、][0-9]+-[0-9]+)*(?: ?章)?）/）/g'

# 消したものを指すところが残っていないか（残っていたら止める）
REFS='CLAUDE\.md|HISTORY\.md|AGENTS\.md|ai_factory|make-review-copy|testflight\.sh|testflight-check|eas-update\.mjs|iphone\.sh|iphone-devices|android\.sh|deploy-site|desktop/update\.sh|\.eas/workflows|Itokichi0000|自分専用'
if grep -rInE --exclude-dir=node_modules "$REFS" "$SNAP" >"$WORK/refs" 2>/dev/null; then
  echo "消したファイル・個人的なものを指すところが残っています。写すのをやめました：" >&2
  sed "s#^$SNAP/##" "$WORK/refs" >&2
  exit 1
fi

# 秘密が入っていないか（入っていたら止める）
if grep -rIlE "nsec1[02-9ac-hj-np-z]{58}|nostr\+walletconnect://[0-9a-f]{64}\?[^\"' ]*secret=[0-9a-f]{64}|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY" "$SNAP" >"$WORK/hits" 2>/dev/null; then
  echo "秘密鍵・接続文字列らしいものが入っています。写すのをやめました：" >&2
  sed "s#^$SNAP/##" "$WORK/hits" >&2
  exit 1
fi
for f in .env server/.env desktop/.env; do
  if [ -e "$SNAP/$f" ]; then
    echo "$f が入っています。写すのをやめました" >&2
    exit 1
  fi
done

if [ -n "$OUT" ]; then
  mkdir -p "$OUT"
  cp -R "$SNAP"/. "$OUT"/
  echo "✓ 写しを $OUT に作りました（送っていません）"
  exit 0
fi

# 毎回、履歴のない 1 つのコミットにして強制 push する（前の写しの中身を履歴に残さない）
mkdir -p "$WORK/repo"
cp -R "$SNAP"/. "$WORK/repo"/
cd "$WORK/repo"
git init --quiet -b main
git add -A
git -c user.name="Noroshi" -c user.email="noreply@users.noreply.github.com" commit --quiet -m "Noroshi（${SHA}）"
echo "→ 送ります（main。前の履歴は置き換えます）：$REMOTE"
git push --quiet --force "$REMOTE" "HEAD:main"
echo "✓ noroshi-review を ${SHA} の中身にしました（1 つのコミット）"
