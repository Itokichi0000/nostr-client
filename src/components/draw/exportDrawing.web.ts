// 描いた絵を PNG にする（Web 版・Mac アプリ）。線と同じ path を canvas に描く（Path2D は SVG の path をそのまま読める）
import type Svg from "react-native-svg";

import type { PickedMedia } from "@/lib/upload";
import { EXPORT_PX, inkPath, PAPER, pngMedia, type Stroke } from "./ink";
import { t } from "@/i18n";

export async function exportDrawing(_svg: Svg | null, strokes: Stroke[], paper: string): Promise<PickedMedia> {
  if (typeof document === "undefined" || typeof Path2D === "undefined") throw new Error(t("このブラウザでは絵を書き出せません"));
  const canvas = document.createElement("canvas");
  canvas.width = EXPORT_PX;
  canvas.height = EXPORT_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(t("このブラウザでは絵を書き出せません"));
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, EXPORT_PX, EXPORT_PX);
  ctx.scale(EXPORT_PX / PAPER, EXPORT_PX / PAPER);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    const d = inkPath(s.pts);
    if (!d) continue;
    ctx.strokeStyle = s.color ?? paper;
    ctx.lineWidth = s.width;
    ctx.stroke(new Path2D(d));
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error(t("絵を書き出せませんでした"));
  return pngMedia(URL.createObjectURL(blob), { file: blob, size: blob.size });
}
