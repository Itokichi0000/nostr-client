// 枠とステッカーを重ねた写真を、1 枚の PNG にする（iPhone・Android）。落書きリプライ（下に敷いた画像＋線）と同じ道：
// 画面に出している SVG（写真・枠・ステッカーが全部入っている）を、react-native-svg の toDataURL で決めた大きさに書き出す。
// Web 版は exportFrame.web.ts（canvas）
import type Svg from "react-native-svg";

import type { PickedMedia } from "@/lib/upload";
import { exportDrawing } from "../exportDrawing";
import type { FrameLayout, Sticker } from "./frames";
import type { LoadedImage } from "./loadPicked";

export type FrameJob = { layout: FrameLayout; image: LoadedImage; stickers: readonly Sticker[]; long: number };

export function exportFrame(svg: Svg | null, job: FrameJob): Promise<PickedMedia> {
  return exportDrawing(svg, { strokes: [], paper: null, sheet: job.layout.sheet, long: job.long });
}
