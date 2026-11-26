#!/usr/bin/env bash
# 点検用の写し（noroshi-review）を、いまのコードで作り直す（CLAUDE.md 10-69 の手順）。
#
#   bash scripts/make-review-copy.sh                 … 写しを作って、noroshi-review に 1 つのコミットとして送る
#   bash scripts/make-review-copy.sh --out <フォルダ> … 写しをフォルダに作るだけ（送らない。中身を見るとき）
#   REVIEW_REMOTE=<URL> bash scripts/make-review-copy.sh … 送り先を変える
#
# 写しには履歴を入れない（git archive）。CLAUDE.md・HISTORY.md・AI-FACTORY-SETUP.md・docs/・.github/ を除き、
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

# 開発の経緯・作業の指示・CI の設定は写さない
rm -rf "$SNAP/CLAUDE.md" "$SNAP/HISTORY.md" "$SNAP/AI-FACTORY-SETUP.md" "$SNAP/docs" "$SNAP/.github"
cp docs/review/SECURITY.md "$SNAP/SECURITY.md"
cp docs/review/ARCHITECTURE.md "$SNAP/ARCHITECTURE.md"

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

echo "→ 写しのリポジトリを取ってきます：$REMOTE"
if ! git clone --quiet --depth 1 "$REMOTE" "$WORK/repo" 2>"$WORK/clone.log"; then
  if grep -qi "empty repository" "$WORK/clone.log"; then
    mkdir -p "$WORK/repo"
    git -C "$WORK/repo" init --quiet
    git -C "$WORK/repo" remote add origin "$REMOTE"
  else
    cat "$WORK/clone.log" >&2
    echo "写しのリポジトリを取ってこられませんでした。URL と、GitHub にログインできているかを確かめてください" >&2
    exit 1
  fi
fi

# 中身を入れ替える（.git だけ残す）
find "$WORK/repo" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R "$SNAP"/. "$WORK/repo"/

cd "$WORK/repo"
git add -A
if git diff --cached --quiet; then
  echo "✓ 写しはもう最新です（${SHA}）"
  exit 0
fi
BRANCH="$(git symbolic-ref --short HEAD 2>/dev/null || echo main)"
git commit --quiet -m "点検用の写し（${SHA}）"
echo "→ 送ります（${BRANCH}）"
git push --quiet origin "HEAD:${BRANCH}"
echo "✓ noroshi-review を ${SHA} の中身にしました"
