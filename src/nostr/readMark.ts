// 「ここまで読んだ」の印。フィードごと・アカウントごとに、見えたいちばん新しい投稿の時刻を端末に覚える
import { kv } from "@/lib/kv";

const keyOf = (id: string) => `noroshi.readMark.${id}`;

export function loadReadMark(id: string): number {
  return Number(kv.getItem(keyOf(id)) ?? 0) || 0;
}

/** 前に覚えた時刻より新しいときだけ書く（古い投稿を読み返しても印は戻らない） */
export function saveReadMark(id: string, at: number) {
  if (at > loadReadMark(id)) kv.setItem(keyOf(id), String(at));
}
