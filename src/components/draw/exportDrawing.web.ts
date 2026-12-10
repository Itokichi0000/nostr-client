// 描いた絵を PNG にする（Web 版・Mac アプリ）。画面の SVG と同じものを canvas に描く（Path2D は SVG の path をそのまま読める）。
// 下に敷いた画像・カード → 線の順に重ねる。透明な紙（画像・カードの上、スタンプ）の消しゴムは、線だけを描いた別の canvas の上で
// 本当に消してから（destination-out）、下の絵に重ねる
import type Svg from "react-native-svg";

import type { PickedMedia } from "@/lib/upload";
import type { ExportJob } from "./exportDrawing";
import { CARD_FONT } from "./InkLayers";
import { exportSize, inkPath, pngMedia } from "./ink";
import type { CardItem } from "./noteCard";
import { t } from "@/i18n";

export type { ExportJob } from "./exportDrawing";

function drawCard(ctx: CanvasRenderingContext2D, items: CardItem[]) {
  for (const it of items) {
    if (it.k === "rect") {
      ctx.beginPath();
      if (it.r > 0 && typeof ctx.roundRect === "function") ctx.roundRect(it.x, it.y, it.w, it.h, it.r);
      else ctx.rect(it.x, it.y, it.w, it.h);
      ctx.fillStyle = it.fill;
      ctx.fill();
      if (it.stroke && it.sw) {
        ctx.strokeStyle = it.stroke;
        ctx.lineWidth = it.sw;
        ctx.stroke();
      }
    } else if (it.k === "circle") {
      ctx.beginPath();
      ctx.arc(it.cx, it.cy, it.r, 0, Math.PI * 2);
      ctx.fillStyle = it.fill;
      ctx.fill();
    } else {
      ctx.font = `${it.bold ? "700" : "400"} ${it.size}px ${CARD_FONT}`;
      ctx.textAlign = it.anchor === "middle" ? "center" : "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = it.fill;
      ctx.fillText(it.text, it.x, it.y);
    }
  }
}

export async function exportDrawing(_svg: Svg | null, job: ExportJob): Promise<PickedMedia> {
  if (typeof document === "undefined" || typeof Path2D === "undefined") throw new Error(t("このブラウザでは絵を書き出せません"));
  const size = exportSize(job.sheet, job.long);
  const scale = size.width / job.sheet.w;
  const make = () => {
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(t("このブラウザでは絵を書き出せません"));
    return { canvas, ctx };
  };
  const { canvas, ctx } = make();
  if (job.paper) {
    ctx.fillStyle = job.paper;
    ctx.fillRect(0, 0, size.width, size.height);
  }
  if (job.image) {
    // 取り込んだ写し（このページの blob:）なので、中身を読める。紙いっぱいに、はみ出すところは切る（画面の SVG と同じ）
    const bmp = await createImageBitmap(await (await fetch(job.image.uri)).blob());
    const s = Math.max(size.width / bmp.width, size.height / bmp.height);
    const w = bmp.width * s;
    const h = bmp.height * s;
    ctx.drawImage(bmp, (size.width - w) / 2, (size.height - h) / 2, w, h);
    bmp.close?.();
  }
  if (job.card) {
    ctx.save();
    ctx.scale(scale, scale);
    drawCard(ctx, job.card);
    ctx.restore();
  }
  // 線。透明な紙では別の canvas に描いて、消しゴムで本当に消してから重ねる
  const ink = job.paper ? { canvas, ctx } : make();
  ink.ctx.save();
  ink.ctx.scale(scale, scale);
  ink.ctx.lineCap = "round";
  ink.ctx.lineJoin = "round";
  for (const s of job.strokes) {
    const d = inkPath(s.pts);
    if (!d) continue;
    if (job.paper) ink.ctx.strokeStyle = s.color ?? job.paper;
    else {
      ink.ctx.globalCompositeOperation = s.color === null ? "destination-out" : "source-over";
      ink.ctx.strokeStyle = s.color ?? "#000000";
    }
    ink.ctx.lineWidth = s.width;
    ink.ctx.stroke(new Path2D(d));
  }
  ink.ctx.restore();
  if (ink.canvas !== canvas) ctx.drawImage(ink.canvas, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error(t("絵を書き出せませんでした"));
  return pngMedia(URL.createObjectURL(blob), size, { file: blob, size: blob.size });
}

/** 作った GIF（描いていく様子）を、添付と同じ形にする（Web 版：Blob で持つ） */
export function gifMedia(bytes: Uint8Array, size: { width: number; height: number }): PickedMedia {
  const file = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: "image/gif" });
  return { uri: URL.createObjectURL(file), mime: "image/gif", width: size.width, height: size.height, file, size: bytes.length };
}
