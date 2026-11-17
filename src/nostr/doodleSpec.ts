// 落書きの独自の決まり（kind 番号・タグ名）は、ここ 1 か所。くわしい形は docs/doodle.md。
// 画面の部品もライブラリも持たない（Node のテストからも読む）。
//
// ほかの Nostr クライアントで壊れないこと：投稿はふつうの kind 1（本文に画像の URL、NIP-92 の imeta）。
// 描き順のデータは別のイベント（kind 2773）に置き、kind 1 からは知らないクライアントが読み飛ばすタグ（noroshi-doodle）で指す。
// e タグは使わない（NIP-10 の返信・メンションと読まれるため）

/**
 * 描き順（ストローク）のイベントの kind。ふつうの（置き換えない）イベント。
 * NIPs の一覧（2026-11-17）に 2773 はなく、Noroshi は 2771（足あと）・2772（見ました）を使っている
 */
export const DOODLE_STROKES_KIND = 2773;

/** kind 1（や 1111・20）から、描き順のイベントを指すタグ：["noroshi-doodle", <イベントの id>, <リレーの手がかり>, <画像の sha256>] */
export const DOODLE_REF_TAG = "noroshi-doodle";

/** 描き順のイベントの alt（NIP-31。この kind を知らないクライアントが出す文） */
export const DOODLE_STROKES_ALT = "Doodle stroke data for replay (Noroshi)";

/** 落書きの画像の alt の既定（NIP-92 の imeta。本人が説明を書けば、そちらを使う） */
export const DOODLE_IMAGE_ALT = "落書き"; // i18n-ignore（リレーに送る中身）
export const DOODLE_REPLY_ALT = "落書きの返信"; // i18n-ignore（リレーに送る中身）

/** 手描きスタンプの名前（NIP-30 の shortcode）。半角の英数字と _ だけ */
export const STAMP_SHORTCODE = /^[A-Za-z0-9_]{1,30}$/;

const HEX64 = /^[0-9a-f]{64}$/;

export type DoodleRef = { id: string; relay?: string; x: string };

/** kind 1 に付ける、描き順のイベントへの参照 */
export function doodleRefTag(ref: DoodleRef): string[] {
  return [DOODLE_REF_TAG, ref.id, ref.relay ?? "", ref.x];
}

/** 投稿のタグから、描き順への参照を読む（形のおかしいものは捨てる。1 つの投稿に 8 つまで） */
export function readDoodleRefs(tags: readonly (readonly string[])[]): DoodleRef[] {
  const out: DoodleRef[] = [];
  for (const tag of tags) {
    if (tag[0] !== DOODLE_REF_TAG) continue;
    const id = tag[1];
    const x = tag[3];
    if (typeof id !== "string" || !HEX64.test(id) || typeof x !== "string" || !HEX64.test(x)) continue;
    const relay = typeof tag[2] === "string" && /^wss?:\/\//i.test(tag[2]) && tag[2].length <= 200 ? tag[2] : undefined;
    out.push(relay ? { id, relay, x } : { id, x });
    if (out.length >= 8) break;
  }
  return out;
}

/** 描き順のイベント（kind 2773）のタグ。x：できあがった画像の sha256、dim：画像の大きさ */
export function strokesEventTags(image: { sha256: string; width?: number; height?: number }): string[][] {
  const tags: string[][] = [["x", image.sha256]];
  if (image.width && image.height) tags.push(["dim", `${image.width}x${image.height}`]);
  tags.push(["alt", DOODLE_STROKES_ALT]);
  return tags;
}

/**
 * 取り寄せた描き順のイベントが、その投稿のものか（署名は取り寄せるところで確かめる）：
 * kind が合っている・書いた人が投稿と同じ・id が参照と同じ・x タグが参照の画像と同じ
 */
export function strokesEventMatches(event: { id: string; kind?: number; pubkey: string; tags: readonly (readonly string[])[] }, ref: DoodleRef, author: string): boolean {
  if (event.kind !== DOODLE_STROKES_KIND || event.pubkey !== author || event.id !== ref.id) return false;
  return event.tags.some((t) => t[0] === "x" && t[1] === ref.x);
}

/** 投稿を消すとき、一緒に消す描き順のイベントの id */
export function strokesIdsOf(tags: readonly (readonly string[])[]): string[] {
  return readDoodleRefs(tags).map((r) => r.id);
}
