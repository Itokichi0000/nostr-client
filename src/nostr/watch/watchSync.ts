// Apple Watch とのやり取り（Web・Mac 版では何もしない）。iPhone は watchSync.native.ts
// 形は watchSpec.ts、全体は docs/watch-app.md

/** ログイン中に Services が呼ぶ。止める関数を返す */
export function startWatchSync(_owner: string): () => void {
  return () => {};
}
