// 一覧の写真を読み終わったときに、ふわっと出す長さ（ぱっと出ると引っかかって見える。Instagram と同じくらい短く）。
// アイコン・絵文字は数が多く小さいので 0 のまま
import { onMemoryPressure } from "@/lib/memoryTrim";

export const IMAGE_FADE_MS = 150;

// 一度ふわっと出した写真の URL。expo-image（iPhone）は、メモリに残っている写真を出すときも毎回 transition の
// 長さだけ溶かして出すので、上へ戻ってきた行・使い回した行で、もう見た写真が一瞬消えて浮かび直していた
// （スクロールの途中でちらちらする）。見た写真は、二度目からはそのまま出す（Instagram・写真アプリと同じ）
const shown = new Set<string>();
const MAX_SHOWN = 1500;

onMemoryPressure((level) => {
  // メモリから写真が追い出されるころなので、次は改めてふわっと出す
  if (level === "hard") shown.clear();
});

/** この写真を出すときの transition の長さ（もう見た写真なら 0） */
export function imageFade(url: string | null | undefined): number {
  return url && shown.has(url) ? 0 : IMAGE_FADE_MS;
}

/** 写真を読み終わったときに呼ぶ（次からはふわっとさせない） */
export function markImageShown(url: string | null | undefined) {
  if (!url || shown.has(url)) return;
  shown.add(url);
  if (shown.size > MAX_SHOWN) shown.delete(shown.values().next().value as string);
}
