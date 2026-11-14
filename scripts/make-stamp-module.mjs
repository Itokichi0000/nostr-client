// assets/stamps/*.png（のろしスタンプと文字スタンプ）を、アプリに同梱する base64 のモジュール（src/nostr/stamps/data.ts）に変換する
// 使い方: node scripts/make-stamp-module.mjs
import fs from "node:fs";
import path from "node:path";

import { MOJI } from "./stamps/moji.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const dir = path.join(root, "assets/stamps");
const ORDER = ["iine", "wakaru", "kusa", "atsui", "zap", "azasu", "otsu", "miteru", "ohayo", "oyasumi", "suki", "bikkuri", "naku", "naruhodo", "omedeto", "erai", "hodl", "kanpai", "hitoiki", "ok", "zabuton", "harisen"];
const LABEL = {
  iine: "いいね",
  wakaru: "わかる",
  kusa: "草",
  atsui: "アツい",
  zap: "ZAP",
  azasu: "あざす",
  otsu: "おつ",
  miteru: "みてる",
  ohayo: "おはよう",
  oyasumi: "おやすみ",
  suki: "すき",
  bikkuri: "びっくり",
  naku: "かなしい",
  naruhodo: "なるほど",
  omedeto: "おめでとう",
  erai: "えらい",
  hodl: "ガチホ",
  kanpai: "かんぱい",
  hitoiki: "ひといき",
  ok: "OK",
  // お笑いのスタンプ（scripts/stamps/render-comic.mjs で作ったもの）
  zabuton: "座布団一枚",
  harisen: "なんでやねん",
};
const lines = ORDER.map((id) => {
  const b64 = fs.readFileSync(path.join(dir, `${id}.png`)).toString("base64");
  return `  { id: "${id}", label: "${LABEL[id]}", png: "${b64}" },`;
});
// 文字スタンプ（scripts/stamps/render-moji.mjs で作ったもの）
for (const m of MOJI) {
  const b64 = fs.readFileSync(path.join(dir, `moji_${m.id}.png`)).toString("base64");
  lines.push(`  { id: "moji_${m.id}", label: "${m.label}", group: "moji", png: "${b64}" },`);
}
const out = `// 自動生成（scripts/make-stamp-module.mjs）。手で編集しない
// i18n-ignore-file（label はリアクション・DM で送る中身。画面では出すところで t(label) で訳す）
export type StampData = { id: string; label: string; png: string; group?: "moji" };

export const STAMP_DATA: StampData[] = [
${lines.join("\n")}
];
`;
fs.mkdirSync(path.join(root, "src/nostr/stamps"), { recursive: true });
fs.writeFileSync(path.join(root, "src/nostr/stamps/data.ts"), out);
console.log("wrote src/nostr/stamps/data.ts", out.length, "bytes");
