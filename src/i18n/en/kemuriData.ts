// 英語の辞書：Kemuri 2 の土台（重ねるもの components/story/StoryLayers.tsx・コメントを送る nostr/storyComments.ts・地と書体 theme/storyLook.ts）
import type { Dict } from "../index";

const kemuriData: Dict = {
  // ── ステッカーの読み上げの名前・札
  "投票：{q}": "Poll: {q}",
  "クイズ：{q}": "Quiz: {q}",
  "質問：{q}": "Question: {q}",
  "絵文字スライダー：{q}": "Emoji slider: {q}",
  "カウントダウン：{q}": "Countdown: {q}",
  "リンク：{q}": "Link: {q}",
  "あなたも：{q}": "Add yours: {q}",
  "答えを書く": "Type your answer",
  "みんなの平均 {n}": "Average {n}",
  "あなたも": "Add yours",
  "終わりました": "Ended",
  "あと {d} 日 {h} 時間": "{d}d {h}h left",
  // ── コメント・リアクション・答えを送る
  "この Kemuri には送れません": "You can't send to this Kemuri",
  "自分の Kemuri には、ここから送れません": "You can't send this to your own Kemuri",
  "届けられませんでした。少し待ってからもう一度お試しください": "Couldn't deliver it. Please try again in a moment",
  "コメントを入力してください": "Type a comment",
  "この答えは送れません": "This answer can't be sent",
  "答えを入力してください": "Type an answer",
  // ── 地のグラデーション・書体（theme/storyLook.ts）
  "オーロラ": "Aurora",
  "海": "Ocean",
  "キャンディ": "Candy",
  "森": "Forest",
  "モノクロ": "Mono",
  "まる": "Rounded",
  "明朝": "Serif",
  "等幅": "Monospace",
  "手書き": "Handwritten",
};

export default kemuriData;
