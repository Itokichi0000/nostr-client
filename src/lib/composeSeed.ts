// アプリの中から投稿画面に文を入れて開く（今日のふりかえりを投稿するときなど）。
// URL の text= で入れると「リンクから入った文」の注意が出るので、アプリの中から入れるときはこちらを使う
let seed: string | null = null;

export function setComposeSeed(text: string) {
  seed = text;
}

/** 入れておいた文（投稿画面を開いたときに読む。読み終えたら clearComposeSeed） */
export function peekComposeSeed(): string | null {
  return seed;
}

export function clearComposeSeed() {
  seed = null;
}
