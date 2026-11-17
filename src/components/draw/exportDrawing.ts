// 描いた絵を PNG にする（iPhone・Android：react-native-svg の toDataURL）。Web 版は exportDrawing.web.ts（canvas）
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type Svg from "react-native-svg";

import { base64ToBytes, bytesToDataUri } from "@/lib/upload";
import { EXPORT_PX, pngMedia, STAMP_PX, type Drawn, type ExportOptions, type Stroke } from "./ink";
import { withStrokes } from "./strokeData";
import { t } from "@/i18n";

/** 紙を塗るかどうか（transparent）は、描いている SVG の側で決まる（DrawPad が紙の Rect を置かない） */
export function exportDrawing(svg: Svg | null, strokes: Stroke[], paper: string, options: ExportOptions = {}): Promise<Drawn> {
  const px = options.transparent ? STAMP_PX : EXPORT_PX;
  return new Promise((resolve, reject) => {
    if (!svg) return reject(new Error(t("絵を書き出せませんでした")));
    const timer = setTimeout(() => reject(new Error(t("絵を書き出せませんでした（時間切れ）"))), 10_000);
    try {
      svg.toDataURL(
        (raw) => {
          clearTimeout(timer);
          const b64 = (raw ?? "").replace(/^data:image\/png;base64,/, "");
          if (!b64) return reject(new Error(t("絵を書き出せませんでした")));
          try {
            const png = base64ToBytes(b64);
            // 描く過程の再生：線のデータを絵の中に入れる（入らなければ、絵だけ）
            const { bytes, embedded } = options.replay ? withStrokes(png, strokes, paper) : { bytes: png, embedded: false };
            const uri = embedded ? bytesToDataUri(bytes, "image/png") : `data:image/png;base64,${b64}`;
            // 大きさ（size）を書いておく：書いていないと、送る前に描き直されて（lib/upload.ts の shrinkOnDevice）、中の線のデータが落ちる
            resolve({
              media: pngMedia(uri, { base64: uri.slice(uri.indexOf(",") + 1), size: bytes.length, width: px, height: px }),
              strokesHash: embedded ? bytesToHex(sha256(bytes)) : undefined,
            });
          } catch (e) {
            reject(e instanceof Error ? e : new Error(String(e)));
          }
        },
        { width: px, height: px },
      );
    } catch (e) {
      clearTimeout(timer);
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}
