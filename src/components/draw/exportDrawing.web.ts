// 描いた絵を PNG にする（Web 版・Mac アプリ）。線と同じ path を canvas に描く（Path2D は SVG の path をそのまま読める）
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type Svg from "react-native-svg";

import { EXPORT_PX, inkPath, PAPER, pngMedia, STAMP_PX, type Drawn, type ExportOptions, type Stroke } from "./ink";
import { withStrokes } from "./strokeData";
import { t } from "@/i18n";

export async function exportDrawing(_svg: Svg | null, strokes: Stroke[], paper: string, options: ExportOptions = {}): Promise<Drawn> {
  if (typeof document === "undefined" || typeof Path2D === "undefined") throw new Error(t("このブラウザでは絵を書き出せません"));
  const px = options.transparent ? STAMP_PX : EXPORT_PX;
  const canvas = document.createElement("canvas");
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(t("このブラウザでは絵を書き出せません"));
  // スタンプ（transparent）は紙を塗らない
  if (!options.transparent) {
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, px, px);
  }
  ctx.scale(px / PAPER, px / PAPER);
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
  if (!options.replay) return { media: pngMedia(URL.createObjectURL(blob), { file: blob, size: blob.size, width: px, height: px }) };
  // 描く過程の再生：線のデータを絵の中に入れる（入らなければ、絵だけ）
  const { bytes, embedded } = withStrokes(new Uint8Array(await blob.arrayBuffer()), strokes, paper);
  if (!embedded) return { media: pngMedia(URL.createObjectURL(blob), { file: blob, size: blob.size, width: px, height: px }) };
  const out = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: "image/png" });
  return { media: pngMedia(URL.createObjectURL(out), { file: out, size: out.size, width: px, height: px }), strokesHash: bytesToHex(sha256(bytes)) };
}
