// 描いた絵を PNG にする（iPhone・Android：react-native-svg の toDataURL。画面に出している SVG を、そのまま決めた大きさで書き出す。
// 紙の色・下に敷いた画像やカード・線・消しゴムのマスクは、どれも SVG の中にあるので 1 枚に重なって出る）。
// Web 版は exportDrawing.web.ts（canvas）
import type Svg from "react-native-svg";

import type { PickedMedia } from "@/lib/upload";
import { exportSize, pngMedia, type Sheet, type Stroke } from "./ink";
import type { LoadedImage } from "./loadBase";
import type { CardItem } from "./noteCard";
import { t } from "@/i18n";

/** 書き出すもの。paper：紙の色（null なら透明）。long：長い辺の px。image・card：下に敷いたもの */
export type ExportJob = { strokes: Stroke[]; paper: string | null; sheet: Sheet; long: number; image?: LoadedImage; card?: CardItem[] };

export function exportDrawing(svg: Svg | null, job: ExportJob): Promise<PickedMedia> {
  const size = exportSize(job.sheet, job.long);
  return new Promise((resolve, reject) => {
    if (!svg) return reject(new Error(t("絵を書き出せませんでした")));
    const timer = setTimeout(() => reject(new Error(t("絵を書き出せませんでした（時間切れ）"))), 10_000);
    try {
      svg.toDataURL(
        (raw) => {
          clearTimeout(timer);
          const b64 = (raw ?? "").replace(/^data:image\/png;base64,/, "");
          if (!b64) return reject(new Error(t("絵を書き出せませんでした")));
          // 大きさ（バイト）も渡す（置く前の下ごしらえで、小さくて軽い絵を描き直さないように）
          resolve(pngMedia(`data:image/png;base64,${b64}`, size, { base64: b64, size: Math.floor((b64.length * 3) / 4) }));
        },
        { width: size.width, height: size.height },
      );
    } catch (e) {
      clearTimeout(timer);
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}
