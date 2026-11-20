// iPhone・Android には WebTransport も WebCodecs もないので、MoQ で声を運ぶ部品はない（Web 版は moqTransport.web.ts）。
// 部屋の画面は「この版では声はまだ聞けません」と「Nests で開く」を出す
import type { AudioTransport } from "./transport";

export const builtinAudioTransport: AudioTransport | null = null;
