// 音声ルーム（MoQ）の部品は、ブラウザに WebCodecs の AudioEncoder・AudioDecoder がないとき、
// libav.js（wasm）で Opus を作り直す道を持つ。その道は import.meta と wasm・Worker を使い、Metro で束ねられず、
// CSP（vercel.json）でも動かない。Noroshi は WebCodecs のあるブラウザ（Chrome・Edge・Mac アプリ・新しい Safari）だけで声を通すので、
// その道を metro.config.js でこのファイルに差し替える（使われたら、声を出せない理由を返す）
export function load() {
  return Promise.reject(new Error("このブラウザでは声を扱えません（WebCodecs がありません）"));
}
export default { load };
