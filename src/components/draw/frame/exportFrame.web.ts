// 枠とステッカーを重ねた写真を、1 枚の PNG にする（Web 版・Mac アプリ）。画面の SVG と同じものを canvas に描く：
// 枠の下の形 → 写真 → 枠の上の形 → ステッカー（置いた順）。枠の形は SVG の path の文字列なので、Path2D がそのまま読める
import type Svg from "react-native-svg";

import { t } from "@/i18n";
import type { PickedMedia } from "@/lib/upload";
import type { FrameJob } from "./exportFrame";
import { CARD_FONT } from "../InkLayers";
import { exportSize, pngMedia } from "../ink";
import { emojiBaseline, emojiFont, stickerBox, type FrameShape } from "./frames";
import { imageElement } from "./loadPicked.web";

export type { FrameJob } from "./exportFrame";

function drawShape(ctx: CanvasRenderingContext2D, s: FrameShape) {
  const p = new Path2D(s.d);
  if (s.fill) {
    ctx.fillStyle = s.fill;
    ctx.fill(p, s.evenodd ? "evenodd" : "nonzero");
  }
  if (s.stroke && s.sw) {
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = s.sw;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke(p);
  }
}

export async function exportFrame(_svg: Svg | null, job: FrameJob): Promise<PickedMedia> {
  if (typeof document === "undefined" || typeof Path2D === "undefined") throw new Error(t("このブラウザでは絵を書き出せません"));
  const { sheet, photo, under, over } = job.layout;
  const size = exportSize(sheet, job.long);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(t("このブラウザでは絵を書き出せません"));
  ctx.scale(size.width / sheet.w, size.height / sheet.h);
  for (const s of under) drawShape(ctx, s);
  // 写真：置く場所いっぱいに。縦横比が少し違うときは、はみ出すところを切る（画面の SVG と同じ）
  const pic = await imageElement(job.image.uri);
  ctx.save();
  ctx.beginPath();
  ctx.rect(photo.x, photo.y, photo.w, photo.h);
  ctx.clip();
  const k = Math.max(photo.w / pic.naturalWidth, photo.h / pic.naturalHeight);
  const w = pic.naturalWidth * k;
  const h = pic.naturalHeight * k;
  ctx.drawImage(pic, photo.x + (photo.w - w) / 2, photo.y + (photo.h - h) / 2, w, h);
  ctx.restore();
  for (const s of over) drawShape(ctx, s);
  for (const s of job.stickers) {
    if (s.kind === "emoji") {
      ctx.font = `${emojiFont(s)}px ${CARD_FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "#000000";
      ctx.fillText(s.text, s.x, emojiBaseline(s));
      continue;
    }
    const img = await imageElement(s.uri).catch(() => null);
    if (!img) continue;
    // 四角の中に、縦横比を保って収める
    const b = stickerBox(s);
    const m = Math.min(b.w / img.naturalWidth, b.h / img.naturalHeight);
    const sw = img.naturalWidth * m;
    const sh = img.naturalHeight * m;
    ctx.drawImage(img, b.x + (b.w - sw) / 2, b.y + (b.h - sh) / 2, sw, sh);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error(t("絵を書き出せませんでした"));
  return pngMedia(URL.createObjectURL(blob), size, { file: blob, size: blob.size });
}
