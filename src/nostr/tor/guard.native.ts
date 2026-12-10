// iPhone・Android：Tor はまだ使えない（第 2・3 段）ので、fetch・WebSocket を包まない（いままでどおりの通信のまま）。
// 実機で確かめていない包みが、Tor をオフにしている人の通信に影響しないようにする（2026-12-10 本人の決定）。
// 第 2 段でネイティブの Tor の窓口を入れるときに、guard.ts と同じ関所を付ける
export function installTorGuard() {
  // 何もしない
}
