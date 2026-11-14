// 描いた絵を PNG にする（iPhone・Android：react-native-svg の toDataURL）。Web 版は exportDrawing.web.ts（canvas）
import type Svg from "react-native-svg";

import type { PickedMedia } from "@/lib/upload";
import { EXPORT_PX, pngMedia, type Stroke } from "./ink";
import { t } from "@/i18n";

export function exportDrawing(svg: Svg | null, _strokes: Stroke[], _paper: string): Promise<PickedMedia> {
  return new Promise((resolve, reject) => {
    if (!svg) return reject(new Error(t("絵を書き出せませんでした")));
    const timer = setTimeout(() => reject(new Error(t("絵を書き出せませんでした（時間切れ）"))), 10_000);
    try {
      svg.toDataURL(
        (raw) => {
          clearTimeout(timer);
          const b64 = (raw ?? "").replace(/^data:image\/png;base64,/, "");
          if (!b64) return reject(new Error(t("絵を書き出せませんでした")));
          resolve(pngMedia(`data:image/png;base64,${b64}`, { base64: b64 }));
        },
        { width: EXPORT_PX, height: EXPORT_PX },
      );
    } catch (e) {
      clearTimeout(timer);
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}
